"""Personel bordro ve ödeme geçmişi PDF üretimi — merkezi PdfExportService."""
from __future__ import annotations

from apps.finans.application.export.report_html_template import finans_report_footer_template
from apps.personel.application.payroll_pdf_html import (
    build_bordro_tekil_html,
    build_bordro_toplu_html,
    build_odeme_gecmisi_html,
)
from shared.export.pdf_export_service import PdfExportService


def render_bordro_tekil_pdf(hakedis, hesaplar, *, generated_by: str = '') -> bytes:
    html_doc = build_bordro_tekil_html(hakedis, hesaplar)
    footer = finans_report_footer_template({'raporu_olusturan': generated_by})
    return PdfExportService.render_bytes(
        html_doc,
        landscape=False,
        footer_template=footer,
        css_page_size=True,
    )


def render_bordro_toplu_pdf(
    kurum,
    ay: int,
    yil: int,
    kayitlar,
    odeme_hesaplari,
    *,
    sube_ad: str = '',
    generated_by: str = '',
) -> bytes:
    html_doc = build_bordro_toplu_html(
        kurum, ay, yil, kayitlar, odeme_hesaplari, sube_ad=sube_ad,
    )
    footer = finans_report_footer_template({'raporu_olusturan': generated_by})
    return PdfExportService.render_bytes(
        html_doc,
        landscape=True,
        footer_template=footer,
        css_page_size=True,
    )


def render_odeme_gecmisi_pdf(
    personel,
    egitim_yili,
    hakedisler,
    avanslar,
    payments,
    *,
    sozlesmeler=None,
    detailed: bool = False,
    generated_by: str = '',
) -> bytes:
    html_doc = build_odeme_gecmisi_html(
        personel,
        egitim_yili,
        hakedisler,
        avanslar,
        payments,
        sozlesmeler=sozlesmeler,
        detailed=detailed,
    )
    footer = finans_report_footer_template({'raporu_olusturan': generated_by})
    return PdfExportService.render_bytes(
        html_doc,
        landscape=False,
        footer_template=footer,
        css_page_size=True,
    )
