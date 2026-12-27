"""Etüt Merkezi v2 — güvenlik, izolasyon ve iş mantığı regresyon testleri."""
from datetime import date, time, timedelta
import json

from django.contrib.auth import get_user_model
from django.test import Client, TestCase
from django.utils import timezone

from apps.etut_merkezi.enums import (
    AssignmentType,
    AttendanceStatus,
    LockerLockType,
    LockerSize,
    LockerStatus,
    SeatStatus,
    SessionStatus,
    TempSeatingStatus,
)
from apps.etut_merkezi.models import (
    EtutAttendanceRecord,
    EtutAttendanceSession,
    EtutAuditLog,
    EtutHall,
    EtutLocker,
    EtutSchedule,
    EtutSeat,
    EtutTempSeating,
)
from apps.etut_merkezi.services import (
    assign_seat,
    bulk_create_lockers,
    compute_analytics,
    delete_hall,
    expire_overdue_temp_seatings,
    patch_schedule,
    record_attendance_batch,
    replace_student_exemptions,
)


class EtutMerkeziSecurityAndLogicTests(TestCase):
    def setUp(self):
        User = get_user_model()
        self.admin = User.objects.create_superuser(
            username='etut_admin', email='etut_admin@example.com', password='pw',
        )
        self.ctx = {
            'kurum_id': 1,
            'sube_id': 10,
            'user_id': self.admin.pk,
            'actor_name': 'Admin Test',
            'is_admin': True,
            'is_coach': True,
        }
        self.hall = EtutHall.objects.create(
            kurum_id=1, sube_id=10, ad='A1 Sessiz', kod='A1', kapasite=20,
        )
        self.seat = EtutSeat.objects.create(
            hall=self.hall, kurum_id=1, sube_id=10, masa_no='M-01', durum=SeatStatus.AVAILABLE,
        )

    def test_anonymous_request_returns_401(self):
        client = Client()
        resp = client.get('/api/etut-merkezi/overview/')
        self.assertEqual(resp.status_code, 401)
        data = json.loads(resp.content)
        self.assertFalse(data['success'])

    def test_delete_hall_with_active_seat_assignment_fails_cleanly(self):
        assign_seat(
            self.ctx, seat=self.seat, ogrenci_id=901,
            atama_tipi=AssignmentType.PERMANENT, baslangic_tarihi=date.today(),
        )
        with self.assertRaises(ValueError):
            delete_hall(self.ctx, self.hall)

    def test_delete_hall_empty_succeeds_without_uuid_int_error(self):
        hall2 = EtutHall.objects.create(kurum_id=1, sube_id=10, ad='Bos Salon', kod='B9', kapasite=5)
        delete_hall(self.ctx, hall2)
        hall2.refresh_from_db()
        self.assertTrue(hall2.is_deleted)

    def test_expire_overdue_does_not_free_permanently_occupied_seat(self):
        # Kalıcı atama olan masa + geçmişte süresi dolmuş eski bir geçici oturma kaydı
        assign_seat(
            self.ctx, seat=self.seat, ogrenci_id=902,
            atama_tipi=AssignmentType.PERMANENT, baslangic_tarihi=date.today(),
        )
        past = timezone.now() - timedelta(hours=3)
        EtutTempSeating.objects.create(
            kurum_id=1, sube_id=10, hall=self.hall, seat=self.seat, ogrenci_id=903,
            baslangic_zamani=past - timedelta(hours=1),
            beklenen_bitis_zamani=past,
            durum='ACTIVE',
        )
        expired_count = expire_overdue_temp_seatings(self.ctx)
        self.assertEqual(expired_count, 1)
        self.seat.refresh_from_db()
        # Kritik: kalıcı ataması olan masa ASLA boşaltılmamalı!
        self.assertEqual(self.seat.durum, SeatStatus.OCCUPIED)

    def test_bulk_create_lockers_supports_notlar_and_clean_enums(self):
        res = bulk_create_lockers(
            self.ctx, blok='B Blok', prefix='D-', start=41, count=3,
            boyut=LockerSize.LARGE, kilit_tipi=LockerLockType.KEY,
            durum=LockerStatus.AVAILABLE, notlar='Yeni dolap bloğu',
        )
        self.assertEqual(res['created_count'], 3)
        self.assertEqual(EtutLocker.objects.filter(kurum_id=1, sube_id=10).count(), 3)

    def test_replace_exemptions_empty_list_does_not_crash_audit(self):
        created = replace_student_exemptions(self.ctx, ogrenci_id=904, items=[])
        self.assertEqual(created, [])
        self.assertTrue(EtutAuditLog.objects.filter(entity_type='exemption', entity_id__isnull=True).exists())

    def test_patch_schedule_preserves_omitted_plan(self):
        sc = EtutSchedule.objects.create(
            kurum_id=1, sube_id=10, ad='İlk Program',
            haftalik_plan={'0': [{'kod': 'MORNING', 'ad': 'Sabah', 'baslangic': '09:00', 'bitis': '12:00'}]},
        )
        updated = patch_schedule(self.ctx, sc, {'ad': 'Güncel Ad'})
        self.assertEqual(updated.ad, 'Güncel Ad')
        self.assertIn('0', updated.haftalik_plan)

    def test_record_attendance_preserves_omitted_times_and_blocks_closed(self):
        sess = EtutAttendanceSession.objects.create(
            kurum_id=1, sube_id=10, hall=self.hall,
            tarih=date.today(), periyot_kodu='MORNING', baslik='Sabah',
            baslangic_saati=time(9, 0), durum=SessionStatus.OPEN,
        )
        record_attendance_batch(self.ctx, sess, [
            {'ogrenci_id': 905, 'durum': AttendanceStatus.LATE, 'giris_saati': '09:15'},
        ])
        # Yalnızca not güncelle — giris_saati silinmemeli!
        record_attendance_batch(self.ctx, sess, [
            {'ogrenci_id': 905, 'notlar': 'Trafik'},
        ])
        rec = EtutAttendanceRecord.objects.get(session=sess, ogrenci_id=905)
        self.assertEqual(rec.giris_saati, time(9, 15))
        self.assertEqual(rec.notlar, 'Trafik')

        sess.durum = SessionStatus.CLOSED
        sess.save(update_fields=['durum'])
        with self.assertRaises(ValueError):
            record_attendance_batch(self.ctx, sess, [{'ogrenci_id': 905, 'durum': AttendanceStatus.ABSENT}])

    def test_analytics_returns_real_lockers_and_peak_hours(self):
        bulk_create_lockers(self.ctx, blok='A Blok', prefix='D-', start=1, count=4)
        sess = EtutAttendanceSession.objects.create(
            kurum_id=1, sube_id=10, hall=self.hall,
            tarih=date.today(), periyot_kodu='MORNING', baslik='Sabah',
            baslangic_saati=time(10, 0), durum=SessionStatus.OPEN,
        )
        EtutAttendanceRecord.objects.create(
            session=sess, ogrenci_id=906, durum=AttendanceStatus.PRESENT,
        )
        data = compute_analytics(self.ctx, date.today() - timedelta(days=2), date.today())
        self.assertEqual(data['kpi']['toplam_dolap'], 4)
        self.assertEqual(data['salon_karsilastirma'][0]['toplam_dolap'], 4)
        self.assertTrue(any(p['saat'] == '10:00' and p['yogunluk'] == 1 for p in data['en_yogun_saatler']))

    def test_locker_deposit_warning_and_refund_flag(self):
        from apps.etut_merkezi.services import assign_locker, end_locker_assignment
        lk = EtutLocker.objects.create(
            kurum_id=1, sube_id=10, blok='C', dolap_no='C-01', anahtar_no='K-11',
        )
        asg = assign_locker(
            self.ctx, locker=lk, ogrenci_id=910,
            atama_tipi=AssignmentType.PERMANENT, baslangic_tarihi=date.today(),
            depozit_odendi=250,
        )
        self.assertEqual(asg.anahtar_no, 'K-11')
        self.assertEqual(float(asg.depozit_odendi), 250.0)
        ended, warnings = end_locker_assignment(self.ctx, asg, sebep='Mezuniyet')
        self.assertFalse(ended.depozit_iade_edildi)
        self.assertTrue(any('depozit' in w.lower() for w in warnings))

        lk2 = EtutLocker.objects.create(kurum_id=1, sube_id=10, blok='C', dolap_no='C-02')
        asg2 = assign_locker(
            self.ctx, locker=lk2, ogrenci_id=911,
            atama_tipi=AssignmentType.PERMANENT, baslangic_tarihi=date.today(),
            depozit_odendi=100,
        )
        ended2, warnings2 = end_locker_assignment(
            self.ctx, asg2, depozit_iade_edildi=True, anahtar_iade_alindi=True,
        )
        self.assertTrue(ended2.depozit_iade_edildi)
        self.assertEqual(ended2.depozit_iade_tarihi, date.today())
        self.assertFalse(any('depozit' in w.lower() for w in warnings2))

        lk3 = EtutLocker.objects.create(kurum_id=1, sube_id=10, blok='C', dolap_no='C-03')
        asg3 = assign_locker(
            self.ctx, locker=lk3, ogrenci_id=912,
            atama_tipi=AssignmentType.PERMANENT, baslangic_tarihi=date.today(),
            anahtar_durumu='GIVEN',
        )
        ended3, warnings3 = end_locker_assignment(self.ctx, asg3, anahtar_iade_alindi=True)
        self.assertEqual(ended3.anahtar_durumu, 'RETURNED')
        self.assertFalse(any('anahtar' in w.lower() for w in warnings3))

        lk4 = EtutLocker.objects.create(kurum_id=1, sube_id=10, blok='C', dolap_no='C-04')
        asg4 = assign_locker(
            self.ctx, locker=lk4, ogrenci_id=913,
            atama_tipi=AssignmentType.PERMANENT, baslangic_tarihi=date.today(),
            anahtar_durumu='GIVEN',
        )
        ended4, warnings4 = end_locker_assignment(self.ctx, asg4, anahtar_iade_alindi=False)
        self.assertEqual(ended4.anahtar_durumu, 'GIVEN')
        self.assertTrue(any('anahtar' in w.lower() for w in warnings4))

    def test_seat_parity_fields_defaults(self):
        self.assertEqual(self.seat.masa_tipi, 'STANDARD')
        self.assertFalse(self.seat.priz_var_mi)
        self.assertFalse(self.seat.lamba_var_mi)
        self.assertEqual(self.seat.pozisyon_w, 1)
        self.assertEqual(self.seat.pozisyon_h, 1)

    def test_api_assignment_endpoints_require_kutuphane_service(self):
        from unittest.mock import patch

        lk = EtutLocker.objects.create(kurum_id=1, sube_id=10, blok='A', dolap_no='A-99')
        client = Client()
        client.force_login(self.admin)
        dummy_student = type('DummyStudent', (), {'id': 950})()

        def _fake_resolve(_request, kurum_id):
            return 10, None

        with (
            patch('apps.etut_merkezi.security.get_secili_kurum_id', return_value=1),
            patch('apps.etut_merkezi.security.resolve_mandatory_sube', side_effect=_fake_resolve),
            patch('apps.etut_merkezi.views.assert_student_in_scope', return_value=dummy_student),
            patch('apps.ogrenci.services.hizmet_erisim.student_has_hizmet_turu', return_value=False),
        ):
            r_seat = client.post(
                '/api/etut-merkezi/assignments/seats/',
                data=json.dumps({'ogrenci_id': 950, 'hall_id': str(self.hall.id), 'seat_id': str(self.seat.id)}),
                content_type='application/json',
            )
            r_locker = client.post(
                '/api/etut-merkezi/assignments/lockers/',
                data=json.dumps({'ogrenci_id': 950, 'locker_id': str(lk.id)}),
                content_type='application/json',
            )
            r_temp = client.post(
                '/api/etut-merkezi/temp-seatings/',
                data=json.dumps({'ogrenci_id': 950, 'hall_id': str(self.hall.id), 'seat_id': str(self.seat.id)}),
                content_type='application/json',
            )
        for resp in (r_seat, r_locker, r_temp):
            self.assertEqual(resp.status_code, 400)
            payload = json.loads(resp.content)
            self.assertFalse(payload['success'])
            self.assertIn('kütüphane hizmeti', payload['error'].lower())

        with (
            patch('apps.etut_merkezi.security.get_secili_kurum_id', return_value=1),
            patch('apps.etut_merkezi.security.resolve_mandatory_sube', side_effect=_fake_resolve),
            patch('apps.etut_merkezi.views.assert_student_in_scope', return_value=dummy_student),
            patch('apps.ogrenci.services.hizmet_erisim.student_has_hizmet_turu', return_value=True),
        ):
            r_ok = client.post(
                '/api/etut-merkezi/assignments/seats/',
                data=json.dumps({'ogrenci_id': 950, 'hall_id': str(self.hall.id), 'seat_id': str(self.seat.id)}),
                content_type='application/json',
            )
            self.assertEqual(r_ok.status_code, 201)
            self.assertTrue(json.loads(r_ok.content)['success'])

    def test_seat_delete_and_status_change_blocked_by_active_temp_seating(self):
        from unittest.mock import patch

        EtutTempSeating.objects.create(
            kurum_id=1,
            sube_id=10,
            hall=self.hall,
            seat=self.seat,
            ogrenci_id=951,
            baslangic_zamani=timezone.now(),
            beklenen_bitis_zamani=timezone.now() + timedelta(hours=2),
            durum=TempSeatingStatus.ACTIVE,
        )
        self.seat.durum = SeatStatus.RESERVED
        self.seat.save(update_fields=['durum'])

        client = Client()
        client.force_login(self.admin)
        url = f'/api/etut-merkezi/halls/{self.hall.id}/seats/{self.seat.id}/'

        def _fake_resolve(_request, kurum_id):
            return 10, None

        with (
            patch('apps.etut_merkezi.security.get_secili_kurum_id', return_value=1),
            patch('apps.etut_merkezi.security.resolve_mandatory_sube', side_effect=_fake_resolve),
        ):
            r_del = client.delete(url)
            r_maint = client.patch(
                url,
                data=json.dumps({'durum': SeatStatus.MAINTENANCE}),
                content_type='application/json',
            )
            r_avail = client.patch(
                url,
                data=json.dumps({'durum': SeatStatus.AVAILABLE}),
                content_type='application/json',
            )

        self.assertEqual(r_del.status_code, 400)
        self.assertIn('geçici oturma', json.loads(r_del.content)['error'].lower())
        self.assertEqual(r_maint.status_code, 409)
        self.assertIn('geçici oturma', json.loads(r_maint.content)['error'].lower())
        self.assertEqual(r_avail.status_code, 409)
        self.seat.refresh_from_db()
        self.assertFalse(self.seat.is_deleted)
        self.assertEqual(self.seat.durum, SeatStatus.RESERVED)

