from datetime import date, time
from decimal import Decimal

from django.test import TestCase

from apps.academic.tests import test_audit_regressions as fixtures
from apps.ozel_ders.domain.models import (
    BirebirDersOturumu,
    BirebirHakedis,
    HakedisAyari,
    HakedisDurumu,
    OturumDurumu,
)
from apps.ozel_ders.services.bordro_bridge import apply_approved_to_bordro
from apps.ozel_ders.services.errors import OzelDersError
from apps.ozel_ders.services.hakedis_service import (
    approve_hakedis,
    bulk_recalculate_month,
    get_hakedis_ayar,
    get_hakedis_cutoff_date,
    list_hakedis,
    open_periods_summary,
    recalculate_for_session,
    save_hakedis_ayar,
    sync_hakedis_for_oturum,
)
from apps.personel.application.sozlesme_service import HakedisService
from apps.personel.infrastructure.sozlesme_repository import HakedisRepository


class HakedisCutoffTests(TestCase):
    setUp = fixtures.AcademicAuditRegressionTests.setUp
    contract = fixtures.AcademicAuditRegressionTests.contract
    approved_individual = fixtures.AcademicAuditRegressionTests.approved_individual

    def scope(self):
        return {'kurum_id': self.kurum.pk, 'sube_id': self.sube.pk, 'egitim_yili_id': self.year.pk}

    def _headers(self):
        return {
            'HTTP_X_KURUM_ID': str(self.kurum.pk),
            'HTTP_X_SUBE_ID': str(self.sube.pk),
            'HTTP_X_EGITIMYILI_ID': str(self.year.pk),
        }

    def _create_session(self, day: date, start: time = time(16, 0), end: time = time(16, 50)):
        return BirebirDersOturumu.objects.create(
            kurum=self.kurum,
            sube=self.sube,
            egitim_yili=self.year,
            session_date=day,
            start_time=start,
            end_time=end,
            ogrenci=self.ogrenci,
            ders=self.ders,
            ogretmen=self.teacher,
            durum=OturumDurumu.ISLENDI,
            is_active=True,
        )

    def test_cutoff_hides_and_skips_pre_cutoff_sessions_without_deleting_them(self):
        contract = self.contract()
        old_approved = self.approved_individual()  # 2025-09
        old_missing = self._create_session(date(2025, 9, 20), time(17, 0), time(17, 50))
        dec_session = self._create_session(date(2025, 12, 10), time(16, 0), time(16, 50))

        save_hakedis_ayar(
            kurum_id=self.kurum.pk,
            sube_id=self.sube.pk,
            baslangic_tarihi=date(2025, 12, 1),
            scope='kurum',
        )
        self.assertEqual(get_hakedis_cutoff_date(self.kurum.pk, self.sube.pk), date(2025, 12, 1))

        # Pre-cutoff sessions remain intact in DB.
        self.assertTrue(BirebirDersOturumu.objects.filter(pk=old_missing.pk).exists())
        self.assertTrue(BirebirDersOturumu.objects.filter(pk=old_approved.oturum_id).exists())

        # List, open periods, sync, recalculate, approve, bulk_recalculate, and transfer skip pre-cutoff.
        self.assertEqual(list_hakedis(**self.scope(), yil=2025, ay=9, include_missing=True), [])
        open_months = [(m['yil'], m['ay']) for m in open_periods_summary(**self.scope())]
        self.assertNotIn((2025, 9), open_months)
        self.assertIn((2025, 12), open_months)

        self.assertIsNone(sync_hakedis_for_oturum(old_missing))
        self.assertFalse(BirebirHakedis.objects.filter(oturum=old_missing).exists())

        with self.assertRaises(OzelDersError) as ctx_rec:
            recalculate_for_session(old_missing.pk, **self.scope())
        self.assertEqual(ctx_rec.exception.code, 'before_cutoff')

        with self.assertRaises(OzelDersError) as ctx_app:
            approve_hakedis(old_approved.pk, **self.scope())
        self.assertEqual(ctx_app.exception.code, 'before_cutoff')

        res_pre = bulk_recalculate_month(**self.scope(), yil=2025, ay=9, include_all_open=True)
        self.assertEqual(res_pre['total_checked'], 0)

        transfer = apply_approved_to_bordro(**self.scope(), yil=2025, ay=9, preview=True)
        self.assertEqual(transfer['satirlar'], [])
        self.assertEqual(transfer['engeller'], [])

        # Payroll approval for a pre-cutoff month is NOT blocked by pre-cutoff sessions.
        payroll, _ = HakedisRepository().prepare_month(contract, 2025, 9)
        approved, err = HakedisService().onayla(payroll.pk)
        self.assertIsNone(err)
        self.assertEqual(approved.durum, 'ONAYLANDI')

        # Post-cutoff session still appears and recalculates normally.
        dec_rows = list_hakedis(**self.scope(), yil=2025, ay=12, include_missing=True)
        self.assertEqual([r['oturum'] for r in dec_rows], [dec_session.pk])
        res_dec = bulk_recalculate_month(**self.scope(), yil=2025, ay=12, include_all_open=True)
        self.assertEqual(res_dec['total_checked'], 1)

    def test_cutoff_blocks_moving_past_bordroya_islendi_and_supports_branch_override(self):
        old = self.approved_individual()
        old.durum = HakedisDurumu.BORDOYA_ISLENDI
        old.save(update_fields=['durum'])

        with self.assertRaises(OzelDersError) as ctx:
            save_hakedis_ayar(
                kurum_id=self.kurum.pk,
                sube_id=self.sube.pk,
                baslangic_tarihi=date(2025, 12, 1),
                scope='kurum',
            )
        self.assertEqual(ctx.exception.code, 'cutoff_conflict')

        # Explicit branch override with None clears cutoff cleanly.
        save_hakedis_ayar(
            kurum_id=self.kurum.pk,
            sube_id=self.sube.pk,
            baslangic_tarihi=None,
            scope='sube',
        )
        self.assertEqual(
            get_hakedis_ayar(kurum_id=self.kurum.pk, sube_id=self.sube.pk),
            {'baslangic_tarihi': None, 'scope': 'sube'},
        )
        self.assertTrue(
            HakedisAyari.objects.filter(kurum=self.kurum, sube=self.sube, baslangic_tarihi__isnull=True).exists()
        )

    def test_hakedis_ayar_api_roundtrip_and_validation(self):
        bad = self.client.put(
            '/api/ozel-ders/hakedis/ayar/',
            data='{"baslangic_tarihi":"2026-12-01-bad","scope":"kurum"}',
            content_type='application/json',
            **self._headers(),
        )
        self.assertEqual(bad.status_code, 400)

        put = self.client.put(
            '/api/ozel-ders/hakedis/ayar/',
            data='{"baslangic_tarihi":"2026-12-01","scope":"kurum"}',
            content_type='application/json',
            **self._headers(),
        )
        self.assertEqual(put.status_code, 200, put.content)
        self.assertEqual(put.json()['data']['baslangic_tarihi'], '2026-12-01')
        self.assertEqual(put.json()['data']['scope'], 'kurum')

        listed = self.client.get(
            '/api/ozel-ders/hakedis/',
            {'yil': 2026, 'ay': 11, 'page': 1},
            **self._headers(),
        )
        self.assertEqual(listed.status_code, 200)
        self.assertEqual(listed.json()['cutoff_date'], '2026-12-01')
        self.assertEqual(listed.json()['pagination']['cutoff_date'], '2026-12-01')
