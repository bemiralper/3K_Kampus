from datetime import time
from decimal import Decimal
from io import BytesIO
from unittest.mock import patch

from django.test import SimpleTestCase, TestCase
from openpyxl import load_workbook

from apps.academic.tests import test_audit_regressions as fixtures
from apps.ozel_ders.services.bordro_bridge import apply_approved_to_bordro
from apps.ozel_ders.services.hakedis_report import build_report
from apps.ozel_ders.services.hakedis_service import (
    cancel_hakedis, list_hakedis, recalculate_for_session, serialize_hakedis, sync_hakedis_for_oturum,
)
from apps.ozel_ders.services.ucret_engine import evaluate
from apps.ozel_ders.tests.test_ucret_engine import _fake_oturum, _fake_sozlesme
from apps.personel.application.sozlesme_service import HakedisService
from apps.personel.infrastructure.sozlesme_repository import HakedisRepository


class EntitlementWorkflowTests(TestCase):
    setUp = fixtures.AcademicAuditRegressionTests.setUp
    contract = fixtures.AcademicAuditRegressionTests.contract
    approved_individual = fixtures.AcademicAuditRegressionTests.approved_individual

    def scope(self):
        return {'kurum_id': self.kurum.pk, 'sube_id': self.sube.pk, 'egitim_yili_id': self.year.pk}

    def test_manual_cancellation_survives_same_attendance_and_requires_explicit_restore(self):
        contract = self.contract()
        row = self.approved_individual()
        row.hesap_detayi = {'ucret_tipi': 'SAAT_BASI', 'sozlesme_id': contract.pk}
        row.save(update_fields=['hesap_detayi'])
        cancel_hakedis(row.pk, **self.scope(), reason='Mutabakat düzeltmesi', user_id=42)
        sync_hakedis_for_oturum(row.oturum)
        row.refresh_from_db()
        self.assertEqual(row.durum, 'IPTAL')
        self.assertEqual(row.islem_gecmisi[-1]['kullanici_id'], 42)
        restored = cancel_hakedis(row.pk, **self.scope(), reason='Belge doğrulandı', restore=True)
        self.assertEqual(restored.durum, 'TASLAK')
        self.assertEqual(restored.tutar, Decimal('300'))

    def test_missing_historic_row_blocks_payroll_and_recalculates_explicitly(self):
        contract = self.contract()
        old = self.approved_individual()
        session = old.oturum
        old.delete()
        rows = list_hakedis(**self.scope(), yil=2025, ay=9, include_missing=True)
        self.assertEqual([(row['durum'], row['oturum']) for row in rows], [('INCELEME', session.pk)])
        payroll, _ = HakedisRepository().prepare_month(contract, 2025, 9)
        approved, error = HakedisService().onayla(payroll.pk)
        self.assertIsNone(approved)
        self.assertIn('1 özel ders hakedişi bekliyor', error)
        calculated = recalculate_for_session(session.pk, **self.scope())
        self.assertEqual(calculated.hesap_detayi['sozlesme_id'], contract.pk)
        self.assertEqual(calculated.durum, 'TASLAK')

    def test_transfer_preview_preserves_data_and_reports_locked_teacher(self):
        contract = self.contract()
        row = self.approved_individual()
        payroll, _ = HakedisRepository().prepare_month(contract, 2025, 9)
        payroll.durum = 'ONAYLANDI'
        payroll.save(update_fields=['durum'])
        plan = apply_approved_to_bordro(**self.scope(), yil=2025, ay=9, preview=True)
        self.assertEqual(plan['engeller'][0]['ogretmen'], self.teacher.tam_ad)
        self.assertEqual(plan['engeller'][0]['bordro_id'], payroll.pk)
        row.refresh_from_db()
        self.assertEqual(row.durum, 'ONAYLANDI')

    def test_list_paginates_and_keeps_period_options_when_filtered(self):
        row = self.approved_individual()
        headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.pk), 'HTTP_X_SUBE_ID': str(self.sube.pk),
            'HTTP_X_EGITIMYILI_ID': str(self.year.pk),
        }
        result = self.client.get('/api/ozel-ders/hakedis/', {
            'yil': 2025, 'ay': 9, 'page': 1, 'durum': 'TASLAK',
        }, **headers)
        self.assertEqual(result.status_code, 200, result.content)
        payload = result.json()
        self.assertEqual(payload['data'], [])
        self.assertEqual(payload['pagination']['period_count'], 1)
        self.assertEqual(payload['pagination']['counts']['ONAYLANDI'], 1)
        self.assertEqual(payload['pagination']['teachers'], [[row.ogretmen_id, row.ogretmen.tam_ad]])

    def test_excel_and_pdf_export_keep_amounts_and_avoid_formulas(self):
        row = serialize_hakedis(self.approved_individual())
        row['ogrenci_ad'] = '=1+1'
        result = build_report([row], 2025, 9, 'xlsx')
        ws = load_workbook(BytesIO(result.content)).active
        self.assertEqual(ws['D3'].data_type, 's')
        self.assertEqual(ws['I3'].value, 300)
        self.assertEqual(ws.page_setup.fitToWidth, 1)
        self.assertTrue(build_report([row], 2025, 9, 'pdf').content.startswith(b'%PDF'))

    def test_open_periods_summary_aggregates_drafts_and_missing_sessions(self):
        from apps.ozel_ders.services.hakedis_service import open_periods_summary

        row = self.approved_individual()  # 2025-09 ONAYLANDI (300)
        row.durum = 'TASLAK'
        row.save(update_fields=['durum'])
        summary = open_periods_summary(**self.scope())
        self.assertEqual(len(summary), 1)
        self.assertEqual(summary[0]['yil'], 2025)
        self.assertEqual(summary[0]['ay'], 9)
        self.assertEqual(summary[0]['taslak_count'], 1)
        self.assertEqual(summary[0]['taslak_total'], 300.0)
        self.assertEqual(summary[0]['missing_count'], 0)

        # exclude_yil / exclude_ay aktif ayı gizler
        self.assertEqual(open_periods_summary(**self.scope(), exclude_yil=2025, exclude_ay=9), [])

        # Hakediş kaydı silinirse kayıtsız (missing_count) olarak sayılır
        row.delete()
        summary2 = open_periods_summary(**self.scope())
        self.assertEqual(summary2[0]['missing_count'], 1)

    def test_resolve_history_actors_batches_user_lookup(self):
        from django.contrib.auth import get_user_model
        from apps.ozel_ders.services.hakedis_service import resolve_history_actors

        User = get_user_model()
        actor = User.objects.create_user(
            username='hk_actor', password='x', first_name='Zeynep', last_name='Arslan',
        )
        row = self.approved_individual()
        cancel_hakedis(row.pk, **self.scope(), reason='Test gerekçesi', user_id=actor.pk)
        row.refresh_from_db()
        serialized = serialize_hakedis(row)
        with self.assertNumQueries(1):
            resolve_history_actors([serialized])
        self.assertEqual(serialized['islem_gecmisi'][-1]['kullanici_ad'], 'Zeynep Arslan')
        # Orijinal JSONField verisi bozulmaz
        self.assertNotIn('kullanici_ad', row.islem_gecmisi[-1])

    def test_hakedis_bordro_geri_al_endpoint_unapplies_open_bordro(self):
        contract = self.contract()
        row = self.approved_individual()
        res = apply_approved_to_bordro(**self.scope(), yil=2025, ay=9)
        self.assertEqual(res['hakedis_linked'], 1)
        row.refresh_from_db()
        self.assertEqual(row.durum, 'BORDOYA_ISLENDI')
        bordro_id = row.aylik_hakedis_id
        self.assertIsNotNone(bordro_id)

        headers = {
            'HTTP_X_KURUM_ID': str(self.kurum.pk),
            'HTTP_X_SUBE_ID': str(self.sube.pk),
            'HTTP_X_EGITIMYILI_ID': str(self.year.pk),
        }
        resp = self.client.post(f'/api/ozel-ders/hakedis/bordro/{bordro_id}/geri-al/', {}, **headers)
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()['data']['geri_alinan'], 1)
        row.refresh_from_db()
        self.assertEqual(row.durum, 'ONAYLANDI')
        self.assertIsNone(row.aylik_hakedis_id)

    def test_serialize_hakedis_includes_session_type_and_end_time(self):
        row = serialize_hakedis(self.approved_individual())
        self.assertIn('end_time', row)
        self.assertIn('oturum_turu', row)
        self.assertIn('oturum_durumu', row)
        self.assertIn('aylik_hakedis_durum', row)
        self.assertIn('aylik_hakedis_durum_display', row)
        self.assertTrue(row['oturum_durumu_display'])

    def test_serialize_hakedis_includes_bordro_status_when_linked(self):
        self.contract()
        row = self.approved_individual()
        apply_approved_to_bordro(**self.scope(), yil=2025, ay=9)
        rows = list_hakedis(**self.scope(), yil=2025, ay=9)
        self.assertEqual(rows[0]['aylik_hakedis_durum'], 'HESAPLANDI')
        self.assertTrue(rows[0]['aylik_hakedis_durum_display'])


class WorkHoursBoundaryTests(SimpleTestCase):
    @patch('apps.ozel_ders.services.ucret_engine._resolve_rule', return_value=None)
    @patch('apps.ozel_ders.services.ucret_engine._get_active_contract')
    def test_only_outside_minutes_are_payable_for_hourly_rate(self, contract, _rule):
        contract.return_value = _fake_sozlesme(turu='KARMA', birim=Decimal('600'))
        result = evaluate(_fake_oturum(start_time=time(17), end_time=time(18)))
        self.assertEqual(result.detay['ucretli_dakika'], 30)
        self.assertEqual(result.tutar, Decimal('300.00'))
