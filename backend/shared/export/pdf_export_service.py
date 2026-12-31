"""
PdfExportService — 3K Kampüs merkezi vektörel PDF dışa aktarma servisi.

Tüm modüller (Etüt Merkezi, Finans, Koçluk, Öğrenci vb.) ayrı ayrı HTML/PDF
motoru kurmak yerine bu servisi kullanmalıdır. İçeride sistemde kurulu olan
Chromium/Playwright motorunu (`apps.communication.application.html_to_pdf`)
yeniden kullanır; Türkçe karakterler, logo, seçilebilir metin ve A4 baskı
kuralları standartlaştırılmıştır.
"""
from __future__ import annotations

import base64
import html as html_lib
import mimetypes
from typing import Any, Sequence

from django.http import HttpResponse

from shared.export import style_manager as sm
from shared.export.style_manager import ExportColumn, ExportStat, ReportMeta


def _logo_data_uri() -> str:
    path = sm.resolve_logo_path()
    if path is None:
        return ""
    try:
        mime, _ = mimetypes.guess_type(str(path))
        data = base64.b64encode(path.read_bytes()).decode("ascii")
        return f"data:{mime or 'image/png'};base64,{data}"
    except Exception:
        return ""


class PdfExportService:
    """Kurumsal A4 vektörel PDF üretimi (tablo listeleri veya özel HTML şablonlar)."""

    @classmethod
    def render_bytes(
        cls,
        html: str,
        *,
        landscape: bool = False,
        footer_template: str | None = None,
        css_page_size: bool = False,
    ) -> bytes:
        from apps.communication.application.html_to_pdf import render_html_to_pdf

        return render_html_to_pdf(
            html,
            landscape=landscape,
            footer_template=footer_template,
            css_page_size=css_page_size,
        )

    @classmethod
    def export_html(
        cls,
        html: str,
        *,
        filename: str = "rapor",
        landscape: bool = False,
        footer_template: str | None = None,
        css_page_size: bool = False,
    ) -> HttpResponse:
        pdf_bytes = cls.render_bytes(
            html,
            landscape=landscape,
            footer_template=footer_template,
            css_page_size=css_page_size,
        )
        response = HttpResponse(pdf_bytes, content_type="application/pdf")
        response["Content-Disposition"] = (
            f'attachment; filename="{sm.safe_filename(filename)}.pdf"'
        )
        return response

    @classmethod
    def build_document_html(
        cls,
        body_html: str,
        *,
        meta: ReportMeta | dict[str, Any],
        stats: Sequence[ExportStat | dict] | None = None,
        orientation: str = "portrait",
        extra_css: str = "",
    ) -> str:
        if isinstance(meta, dict):
            meta = ReportMeta(**meta)
        stat_list = sm.normalize_stats(stats)
        logo_uri = _logo_data_uri()
        page_size = "A4 landscape" if orientation == "landscape" else "A4 portrait"

        meta_parts: list[str] = []
        if meta.kurum_ad:
            meta_parts.append(f"<span><strong>Kurum:</strong> {html_lib.escape(meta.kurum_ad)}</span>")
        if meta.sube_ad:
            meta_parts.append(f"<span><strong>Şube:</strong> {html_lib.escape(meta.sube_ad)}</span>")
        if meta.egitim_yili:
            meta_parts.append(f"<span><strong>Eğitim Yılı:</strong> {html_lib.escape(str(meta.egitim_yili))}</span>")
        meta_parts.append(
            f"<span><strong>Tarih:</strong> {html_lib.escape(sm.format_datetime_display(meta.resolved_generated_at()))}</span>"
        )
        if meta.generated_by:
            meta_parts.append(f"<span><strong>Oluşturan:</strong> {html_lib.escape(meta.generated_by)}</span>")

        stats_html = ""
        if stat_list:
            cards = []
            for st in stat_list:
                if st.type == "currency":
                    val = sm.format_currency_display(st.value, st.currency)
                elif st.type in ("integer", "decimal", "percent"):
                    val = sm.format_cell_display(
                        st.value,
                        ExportColumn(key="_", label="_", type=st.type, currency=st.currency),
                    )
                else:
                    val = str(st.value if st.value is not None else "-")
                cards.append(
                    f'<div class="pdf-stat"><div class="pdf-stat-label">{html_lib.escape(st.label)}</div>'
                    f'<div class="pdf-stat-val">{html_lib.escape(str(val))}</div></div>'
                )
            stats_html = f'<div class="pdf-stats">{"".join(cards)}</div>'

        logo_tag = (
            f'<img class="pdf-logo" src="{logo_uri}" alt="Logo" />'
            if logo_uri
            else f'<div class="pdf-logo-fallback">3K</div>'
        )
        title_esc = html_lib.escape(meta.report_title or "Rapor")
        brand_esc = html_lib.escape(sm.SOFTWARE_FULL_NAME)

        return f"""<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<title>{title_esc}</title>
<style>
  @page {{ size: {page_size}; margin: 12mm 11mm; }}
  * {{ box-sizing: border-box; }}
  body {{
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
    color: #0f172a;
    margin: 0;
    padding: 0;
    font-size: 9.5pt;
    line-height: 1.38;
  }}
  .pdf-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 14px;
    border-bottom: 2.5px solid #0262a7;
    padding-bottom: 10px;
    margin-bottom: 10px;
  }}
  .pdf-head-left {{
    display: flex;
    align-items: center;
    gap: 12px;
  }}
  .pdf-logo {{
    max-height: 40px;
    max-width: 105px;
    object-fit: contain;
  }}
  .pdf-logo-fallback {{
    width: 38px;
    height: 38px;
    border-radius: 8px;
    background: #0262a7;
    color: #fff;
    display: grid;
    place-items: center;
    font-weight: 800;
    font-size: 13pt;
  }}
  .pdf-brand {{
    font-size: 8pt;
    color: #64748b;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }}
  .pdf-title {{
    font-size: 14pt;
    font-weight: 800;
    color: #0f172a;
    margin: 1px 0 0;
  }}
  .pdf-meta {{
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    font-size: 8pt;
    color: #475569;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    padding: 6px 10px;
    margin-bottom: 10px;
  }}
  .pdf-stats {{
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 10px;
  }}
  .pdf-stat {{
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    padding: 6px 11px;
    min-width: 96px;
    background: #ffffff;
  }}
  .pdf-stat-label {{
    font-size: 7.5pt;
    color: #64748b;
    text-transform: uppercase;
    font-weight: 700;
  }}
  .pdf-stat-val {{
    font-size: 12pt;
    font-weight: 800;
    color: #0262a7;
  }}
  table.pdf-table {{
    width: 100%;
    border-collapse: collapse;
    font-size: 8.5pt;
  }}
  table.pdf-table thead {{
    display: table-header-group;
  }}
  table.pdf-table tr {{
    break-inside: avoid;
  }}
  table.pdf-table th {{
    background: #0262a7;
    color: #ffffff;
    font-weight: 700;
    text-align: left;
    padding: 6px 7px;
    border: 1px solid #02548f;
    white-space: nowrap;
  }}
  table.pdf-table td {{
    padding: 5px 7px;
    border: 1px solid #e2e8f0;
    vertical-align: top;
  }}
  table.pdf-table tbody tr:nth-child(even) {{
    background: #f8fafc;
  }}
  .pdf-foot {{
    margin-top: 12px;
    padding-top: 6px;
    border-top: 1px solid #e2e8f0;
    font-size: 7.5pt;
    color: #94a3b8;
    display: flex;
    justify-content: space-between;
  }}
  {extra_css}
</style>
</head>
<body>
  <div class="pdf-head">
    <div class="pdf-head-left">
      {logo_tag}
      <div>
        <div class="pdf-brand">{brand_esc}</div>
        <h1 class="pdf-title">{title_esc}</h1>
      </div>
    </div>
  </div>
  <div class="pdf-meta">{"".join(meta_parts)}</div>
  {stats_html}
  {body_html}
  <div class="pdf-foot">
    <span>{brand_esc}</span>
    <span>{title_esc}</span>
  </div>
</body>
</html>"""

    @classmethod
    def export(
        cls,
        rows: Sequence[dict[str, Any]],
        columns: Sequence[ExportColumn | dict],
        *,
        meta: ReportMeta | dict[str, Any],
        stats: Sequence[ExportStat | dict] | None = None,
        orientation: str = "portrait",
        filename: str | None = None,
    ) -> HttpResponse:
        if isinstance(meta, dict):
            meta = ReportMeta(**meta)
        cols = sm.normalize_columns(columns)

        th_html = "".join(f"<th>{html_lib.escape(c.label)}</th>" for c in cols)
        tr_list = []
        for r in rows:
            tds = []
            for c in cols:
                raw = r.get(c.key, "") if isinstance(r, dict) else ""
                val = sm.format_cell_display(raw, c) if raw not in ("", None) else ""
                tds.append(f"<td>{html_lib.escape(str(val))}</td>")
            tr_list.append(f"<tr>{''.join(tds)}</tr>")

        if not tr_list:
            tr_list.append(
                f'<tr><td colspan="{max(len(cols), 1)}" style="text-align:center;color:#64748b;padding:16px;">Kayıt bulunamadı.</td></tr>'
            )

        body_html = f'<table class="pdf-table"><thead><tr>{th_html}</tr></thead><tbody>{"".join(tr_list)}</tbody></table>'
        full_html = cls.build_document_html(
            body_html,
            meta=meta,
            stats=stats,
            orientation=orientation,
        )
        title = filename or meta.report_title or "rapor"
        return cls.export_html(
            full_html,
            filename=title,
            landscape=(orientation == "landscape"),
        )
