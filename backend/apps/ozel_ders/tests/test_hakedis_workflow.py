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


class WorkHoursBoundaryTests(SimpleTestCase):
    @patch('apps.ozel_ders.services.ucret_engine._resolve_rule', return_value=None)
    @patch('apps.ozel_ders.services.ucret_engine._get_active_contract')
    def test_only_outside_minutes_are_payable_for_hourly_rate(self, contract, _rule):
        contract.return_value = _fake_sozlesme(turu='KARMA', birim=Decimal('600'))
        result = evaluate(_fake_oturum(start_time=time(17), end_time=time(18)))
        self.assertEqual(result.detay['ucretli_dakika'], 30)
        self.assertEqual(result.tutar, Decimal('300.00'))
