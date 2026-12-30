"""Oturum & Yoklama workbench backend servis testleri."""
from __future__ import annotations

from datetime import date, time, timedelta
from unittest.mock import patch

from django.test import TestCase, override_settings

from apps.ozel_ders.domain.models import (
    BirebirDersOturumu,
    OturumDurumu,
    OturumTuru,
    TelafiDurumu,
)
from apps.ozel_ders.services import meta_service, oturum_service
from apps.ozel_ders.services.errors import OzelDersError


@override_settings(PASSWORD_HASHERS=['django.contrib.auth.hashers.MD5PasswordHasher'])
class OturumWorkbenchTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        from apps.egitim_tanimlari.models import Ders
        from apps.egitim_yili.domain.models import EgitimYili
        from apps.kurum.domain.models import Kurum
        from apps.oda.domain.models import Oda
        from apps.ogrenci.domain.models import Ogrenci
        from apps.personel.domain.models import Personel
        from apps.sube.domain.models import Sube

        cls.kurum = Kurum.objects.create(ad='WB Kurum', kod='WBK')
        cls.sube = Sube.objects.create(kurum=cls.kurum, ad='Merkez', kod='WBM')
        cls.ey = EgitimYili.objects.create(baslangic_yil=2026, bitis_yil=2027, aktif_mi=True)
        cls.ogrenci = Ogrenci.objects.create(
            kurum=cls.kurum, sube=cls.sube, ad='Deniz', soyad='Kaya', aktif_mi=True,
        )
        cls.ders = Ders.objects.create(
            kurum=cls.kurum, sube=cls.sube, ad='Fizik', kod='FIZ-WB', kisa_ad='FIZ',
        )
        cls.t1 = Personel.objects.create(
            kurum=cls.kurum, sube=cls.sube, ad='Ali', soyad='Öztürk', aktif_mi=True,
        )
        cls.t2 = Personel.objects.create(
            kurum=cls.kurum, sube=cls.sube, ad='Ayşe', soyad='Demir', aktif_mi=True,
        )
        cls.oda1 = Oda.objects.create(kurum=cls.kurum, sube=cls.sube, ad='Derslik A', kapasite=6)

    def _oturum(self, **kwargs):
        defaults = dict(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.ey,
            session_date=date.today() + timedelta(days=1),
            start_time=time(14, 0),
            end_time=time(15, 0),
            ogrenci=self.ogrenci,
            ders=self.ders,
            ogretmen=self.t1,
            oturum_turu=OturumTuru.OZEL,
            durum=OturumDurumu.PLANLANDI,
            telafi_durumu=TelafiDurumu.GEREKMIYOR,
            is_active=True,
        )
        defaults.update(kwargs)
        return BirebirDersOturumu.objects.create(**defaults)

    def test_meta_includes_odalar(self):
        meta = meta_service.build_meta(kurum_id=self.kurum.id, sube_id=self.sube.id)
        self.assertIn('odalar', meta)
        self.assertEqual([o['ad'] for o in meta['odalar']], ['Derslik A'])

    def test_update_oturum_reschedule_and_room(self):
        o = self._oturum()
        new_date = date.today() + timedelta(days=2)
        with patch('apps.ozel_ders.services.conflict_service.is_holiday', return_value=False):
            updated, warnings = oturum_service.update_oturum(
                o.id,
                {
                    'session_date': new_date.isoformat(),
                    'start_time': '16:00',
                    'end_time': '17:00',
                    'oda_id': self.oda1.id,
                    'notes': 'Veli talebiyle taşındı',
                },
                kurum_id=self.kurum.id,
                sube_id=self.sube.id,
            )
        self.assertEqual(warnings, [])
        self.assertEqual(updated.session_date, new_date)
        self.assertEqual(updated.start_time, time(16, 0))
        self.assertEqual(updated.end_time, time(17, 0))
        self.assertEqual(updated.oda_id, self.oda1.id)
        self.assertEqual(updated.notes, 'Veli talebiyle taşındı')

    def test_update_oturum_notes_only_allowed_when_done(self):
        o = self._oturum(
            session_date=date.today() - timedelta(days=1),
            durum=OturumDurumu.ISLENDI,
        )
        updated, _ = oturum_service.update_oturum(
            o.id, {'notes': 'Kısa ödev verildi'},
            kurum_id=self.kurum.id, sube_id=self.sube.id,
        )
        self.assertEqual(updated.notes, 'Kısa ödev verildi')

        with self.assertRaises(OzelDersError) as ctx:
            oturum_service.update_oturum(
                o.id, {'start_time': '10:00', 'end_time': '11:00'},
                kurum_id=self.kurum.id, sube_id=self.sube.id,
            )
        self.assertEqual(ctx.exception.code, 'status')

    def test_toplu_change_teacher(self):
        o1 = self._oturum(start_time=time(10, 0), end_time=time(11, 0))
        o2 = self._oturum(start_time=time(12, 0), end_time=time(13, 0))
        with patch('apps.ozel_ders.services.conflict_service.is_holiday', return_value=False):
            rows, _ = oturum_service.toplu_change_teacher(
                [o1.id, o2.id], self.t2.id,
                kurum_id=self.kurum.id, sube_id=self.sube.id,
            )
        self.assertEqual(len(rows), 2)
        self.assertTrue(all(r.ogretmen_id == self.t2.id for r in rows))

    def test_summary_counts_global(self):
        self._oturum(
            session_date=date.today() - timedelta(days=2),
            durum=OturumDurumu.PLANLANDI,
        )
        self._oturum(
            session_date=date.today() - timedelta(days=1),
            durum=OturumDurumu.OGRENCI_GELMEDI,
            telafi_durumu=TelafiDurumu.BEKLENIYOR,
        )
        summary = oturum_service.summary_counts(
            kurum_id=self.kurum.id, sube_id=self.sube.id, egitim_yili_id=self.ey.id,
        )
        self.assertGreaterEqual(summary['overdue_pending_count'], 1)
        self.assertEqual(summary['telafi_pending_count'], 1)
        self.assertEqual(summary['oldest_overdue_date'], (date.today() - timedelta(days=2)).isoformat())

    def test_suggest_telafi_slots_avoids_busy(self):
        missed = self._oturum(
            session_date=date.today() - timedelta(days=1),
            start_time=time(15, 0),
            end_time=time(16, 0),
            durum=OturumDurumu.OGRENCI_GELMEDI,
            telafi_durumu=TelafiDurumu.BEKLENIYOR,
        )
        # Occupy tomorrow 15:00–16:00
        tomorrow = date.today() + timedelta(days=1)
        self._oturum(
            session_date=tomorrow,
            start_time=time(15, 0),
            end_time=time(16, 0),
        )
        with patch('apps.ozel_ders.services.conflict_service.blocked_holiday_dates', return_value=set()):
            suggestions = oturum_service.suggest_telafi_slots(
                missed.id, kurum_id=self.kurum.id, sube_id=self.sube.id, limit=3,
            )
        self.assertEqual(len(suggestions), 3)
        for s in suggestions:
            if s['session_date'] == tomorrow.isoformat():
                self.assertNotEqual(s['start_time'], '15:00')

    def test_list_oturumlar_bildirim_ozeti_status_breakdown(self):
        from apps.communication.domain.enums import Channel, MessageDirection, MessageStatus
        from apps.communication.domain.models import Conversation, Message
        from apps.ozel_ders.domain.models import BirebirOturumBildirimLog

        o_read = self._oturum(start_time=time(10, 0), end_time=time(11, 0), durum=OturumDurumu.ISLENDI)
        o_fail = self._oturum(start_time=time(12, 0), end_time=time(13, 0), durum=OturumDurumu.ISLENDI)
        conv = Conversation.objects.create(
            kurum=self.kurum, sube=self.sube, channel=Channel.WHATSAPP,
            contact_phone='+905551112233',
        )
        m_del = Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND, body='Test 1', status=MessageStatus.DELIVERED,
        )
        m_read = Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND, body='Test 2', status=MessageStatus.READ,
        )
        m_fail = Message.objects.create(
            conversation=conv, direction=MessageDirection.OUTBOUND, body='Test 3', status=MessageStatus.FAILED,
        )
        BirebirOturumBildirimLog.objects.create(oturum=o_read, event_key='ozel_ders.islendi', veli_id=1, message=m_del)
        BirebirOturumBildirimLog.objects.create(oturum=o_read, event_key='ozel_ders.islendi', veli_id=2, message=m_read)
        BirebirOturumBildirimLog.objects.create(oturum=o_fail, event_key='ozel_ders.islendi', veli_id=1, message=m_del)
        BirebirOturumBildirimLog.objects.create(oturum=o_fail, event_key='ozel_ders.islendi', veli_id=2, message=m_fail)

        rows = {
            r['id']: r for r in oturum_service.list_oturumlar(
                kurum_id=self.kurum.id, sube_id=self.sube.id,
                start_date=o_read.session_date.isoformat(),
                end_date=o_read.session_date.isoformat(),
            )
        }
        oz_read = rows[o_read.id]['bildirim_ozeti']
        self.assertEqual(oz_read['last_status'], 'READ')
        self.assertEqual(oz_read['read_count'], 1)
        self.assertEqual(oz_read['delivered_count'], 1)
        self.assertEqual(oz_read['failed_count'], 0)

        oz_fail = rows[o_fail.id]['bildirim_ozeti']
        self.assertEqual(oz_fail['last_status'], 'FAILED')
        self.assertEqual(oz_fail['failed_count'], 1)

    def test_toplu_eski_kapat_dry_run_and_apply(self):
        old_p1 = self._oturum(session_date=date.today() - timedelta(days=20), start_time=time(10, 0), end_time=time(11, 0))
        old_p2 = self._oturum(session_date=date.today() - timedelta(days=10), start_time=time(10, 0), end_time=time(11, 0))
        recent = self._oturum(session_date=date.today() - timedelta(days=1), start_time=time(10, 0), end_time=time(11, 0))
        cutoff = (date.today() - timedelta(days=5)).isoformat()

        preview = oturum_service.toplu_eski_kapat(
            before_date=cutoff, kurum_id=self.kurum.id, sube_id=self.sube.id, dry_run=True,
        )
        self.assertEqual(preview['count'], 2)
        self.assertEqual(preview['closed_count'], 0)

        applied = oturum_service.toplu_eski_kapat(
            before_date=cutoff, kurum_id=self.kurum.id, sube_id=self.sube.id, dry_run=False,
        )
        self.assertEqual(applied['closed_count'], 2)

        old_p1.refresh_from_db()
        old_p2.refresh_from_db()
        recent.refresh_from_db()
        self.assertEqual(old_p1.durum, OturumDurumu.IPTAL)
        self.assertEqual(old_p1.telafi_durumu, TelafiDurumu.GEREKMIYOR)
        self.assertEqual(old_p2.durum, OturumDurumu.IPTAL)
        self.assertEqual(recent.durum, OturumDurumu.PLANLANDI)

    def test_summary_counts_single_query(self):
        self._oturum(session_date=date.today() - timedelta(days=2), start_time=time(10, 0), end_time=time(11, 0))
        self._oturum(session_date=date.today(), start_time=time(22, 0), end_time=time(23, 0))
        with self.assertNumQueries(1):
            ozet = oturum_service.summary_counts(kurum_id=self.kurum.id, sube_id=self.sube.id)
        self.assertEqual(ozet['past_day_overdue_count'], 1)
        self.assertEqual(ozet['today_total'], 1)

    def test_suggest_telafi_slots_batched_queries(self):
        missed = self._oturum(
            session_date=date.today() - timedelta(days=1),
            start_time=time(15, 0),
            end_time=time(16, 0),
            durum=OturumDurumu.OGRENCI_GELMEDI,
            telafi_durumu=TelafiDurumu.BEKLENIYOR,
        )
        with patch('apps.ozel_ders.services.conflict_service.blocked_holiday_dates', return_value=set()):
            with self.assertNumQueries(5):
                suggestions = oturum_service.suggest_telafi_slots(
                    missed.id, kurum_id=self.kurum.id, sube_id=self.sube.id, limit=5,
                )
        self.assertEqual(len(suggestions), 5)

    def test_toplu_set_durum_atomic_rollback_on_future(self):
        past = self._oturum(session_date=date.today() - timedelta(days=2), start_time=time(10, 0), end_time=time(11, 0))
        future = self._oturum(session_date=date.today() + timedelta(days=3), start_time=time(10, 0), end_time=time(11, 0))
        with self.assertRaises(OzelDersError) as ctx:
            oturum_service.toplu_set_durum(
                [past.id, future.id],
                OturumDurumu.ISLENDI,
                kurum_id=self.kurum.id,
                sube_id=self.sube.id,
            )
        self.assertEqual(ctx.exception.code, 'future_session')
        past.refresh_from_db()
        future.refresh_from_db()
        self.assertEqual(past.durum, OturumDurumu.PLANLANDI)
        self.assertEqual(future.durum, OturumDurumu.PLANLANDI)

    def test_toplu_eski_kapat_skips_active_telafi_and_approved_hakedis(self):
        from decimal import Decimal
        from apps.ozel_ders.domain.models import BirebirHakedis, HakedisDurumu

        old_day = date.today() - timedelta(days=15)
        cutoff = (date.today() - timedelta(days=5)).isoformat()
        plain = self._oturum(session_date=old_day, start_time=time(9, 0), end_time=time(10, 0))
        with_telafi = self._oturum(session_date=old_day, start_time=time(11, 0), end_time=time(12, 0))
        self._oturum(
            session_date=date.today() + timedelta(days=2),
            start_time=time(14, 0),
            end_time=time(15, 0),
            oturum_turu=OturumTuru.TELAFI,
            replaces_oturum=with_telafi,
        )
        locked = self._oturum(session_date=old_day, start_time=time(13, 0), end_time=time(14, 0))
        BirebirHakedis.objects.create(
            oturum=locked,
            ogretmen=self.t1,
            ders=self.ders,
            tarih=old_day,
            sure_dk=60,
            birim_ucret=Decimal('100.00'),
            tutar=Decimal('100.00'),
            durum=HakedisDurumu.ONAYLANDI,
        )

        res = oturum_service.toplu_eski_kapat(
            before_date=cutoff, kurum_id=self.kurum.id, sube_id=self.sube.id, dry_run=False,
        )
        self.assertEqual(res['closed_count'], 1)
        plain.refresh_from_db()
        with_telafi.refresh_from_db()
        locked.refresh_from_db()
        self.assertEqual(plain.durum, OturumDurumu.IPTAL)
        self.assertEqual(with_telafi.durum, OturumDurumu.PLANLANDI)
        self.assertEqual(locked.durum, OturumDurumu.PLANLANDI)

    def test_timezone_boundary_trt_midnight(self):
        from datetime import datetime, timezone as dt_tz

        # 2026-12-29 22:30 UTC == 2026-12-30 01:30 Europe/Istanbul
        fake_now = datetime(2026, 12, 29, 22, 30, tzinfo=dt_tz.utc)
        self._oturum(session_date=date(2026, 12, 29), start_time=time(18, 0), end_time=time(19, 0))
        self._oturum(session_date=date(2026, 12, 30), start_time=time(10, 0), end_time=time(11, 0))
        with patch('django.utils.timezone.now', return_value=fake_now):
            ozet = oturum_service.summary_counts(kurum_id=self.kurum.id, sube_id=self.sube.id)
        self.assertEqual(ozet['past_day_overdue_count'], 1)
        self.assertEqual(ozet['today_total'], 1)
        self.assertEqual(ozet['oldest_overdue_date'], '2026-12-29')

    def test_toplu_set_durum_rejects_over_200_ids(self):
        with self.assertRaises(OzelDersError) as ctx:
            oturum_service.toplu_set_durum(
                list(range(1, 202)),
                OturumDurumu.ISLENDI,
                kurum_id=self.kurum.id,
                sube_id=self.sube.id,
            )
        self.assertEqual(ctx.exception.code, 'ids')

    def test_toplu_eski_kapat_appends_actor_audit_note(self):
        from django.contrib.auth import get_user_model

        User = get_user_model()
        actor = User.objects.create_user(username='audit_admin', password='x', first_name='Taner', last_name='Alper')
        old_row = self._oturum(
            session_date=date.today() - timedelta(days=12),
            start_time=time(10, 0),
            end_time=time(11, 0),
            notes='İlk not',
        )
        res = oturum_service.toplu_eski_kapat(
            before_date=(date.today() - timedelta(days=5)).isoformat(),
            kurum_id=self.kurum.id,
            sube_id=self.sube.id,
            reason_note='Dönem sonu temizliği',
            user=actor,
        )
        self.assertEqual(res['closed_count'], 1)
        old_row.refresh_from_db()
        self.assertIn('İlk not\n[Eski dönem kapatma · Taner Alper · ', old_row.notes)
        self.assertIn('Dönem sonu temizliği', old_row.notes)

    def test_dev_lan_csrf_origin_verified_after_cache_warm(self):
        from django.test import RequestFactory
        from shared.middleware.dev_lan_csrf import DevLanCsrfViewMiddleware

        rf = RequestFactory()
        mw = DevLanCsrfViewMiddleware(lambda r: None)

        with override_settings(DEBUG=True, CSRF_TRUSTED_ORIGINS=['http://localhost:3000']):
            # İlk istek allowed_origins_exact cached_property değerini doldurur
            req_local = rf.post('/api/test/', HTTP_ORIGIN='http://localhost:3000')
            self.assertTrue(mw._origin_verified(req_local))
            # Ardından gelen LAN iPad Origin'i reddedilmemeli
            req_ipad = rf.post('/api/test/', HTTP_ORIGIN='http://192.168.0.15:3000')
            self.assertTrue(mw._origin_verified(req_ipad))
            # Dış/zararlı Origin hâlâ reddedilmeli
            req_evil = rf.post('/api/test/', HTTP_ORIGIN='https://evil.example')
            self.assertFalse(mw._origin_verified(req_evil))

        with override_settings(DEBUG=False, CSRF_TRUSTED_ORIGINS=['http://localhost:3000']):
            req_ipad_prod = rf.post('/api/test/', HTTP_ORIGIN='http://192.168.0.15:3000')
            self.assertFalse(mw._origin_verified(req_ipad_prod))




