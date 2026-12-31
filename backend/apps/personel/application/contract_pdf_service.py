"""Personel sözleşme belgesi PDF — merkezi PdfExportService (Playwright)."""
from __future__ import annotations

from apps.finans.application.export.report_html_template import finans_report_footer_template
from apps.personel.application.contract_pdf_html import build_personel_sozlesme_html
from apps.personel.application.sozlesme_service import SozlesmeService
from apps.personel.interfaces.sozlesme_serializers import serialize_sozlesme
from shared.export.pdf_export_service import PdfExportService


def render_personel_sozlesme_pdf(
    sozlesme_id: int,
    kurum_id: int,
    *,
    generated_by: str = '',
) -> bytes:
    """Merkezi PdfExportService üzerinden A4 vektörel sözleşme PDF'i üretir."""
    svc = SozlesmeService()
    sozlesme = svc.get(sozlesme_id)
    if not sozlesme or sozlesme.kurum_id != kurum_id:
        raise RuntimeError('Sözleşme bulunamadı.')

    payload = serialize_sozlesme(sozlesme)
    html_doc = build_personel_sozlesme_html(payload)
    footer = finans_report_footer_template({'raporu_olusturan': generated_by})
    return PdfExportService.render_bytes(
        html_doc,
        landscape=False,
        footer_template=footer,
        css_page_size=True,
    )
