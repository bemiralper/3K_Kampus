"""
Finans raporları için markalı HTML şablonu — PDF export.
"""
from __future__ import annotations

import base64
import html
from datetime import datetime
from pathlib import Path
from typing import Any

from django.conf import settings
from django.utils import timezone

BRAND_PRIMARY = "#1F3C88"
BRAND_ACCENT = "#2563eb"
SOFTWARE_NAME = "3K Kampüs"


def finans_report_footer_template(meta: dict[str, Any] | None = None) -> str:
    """Chromium PDF alt bilgi — yazılım adı, tarih, kullanıcı ve sayfa numarası.

    Tüm finans raporlarında (Gelir/Gider dahil) ortak kurumsal alt bilgi standardı.
    """
    meta = meta or {}
    user = html.escape(str(meta.get("raporu_olusturan") or ""))
    now = timezone.localtime(timezone.now()).strftime("%d.%m.%Y %H:%M")
    return f"""
<div style="width:100%;font-size:8px;color:#64748b;padding:0 8mm;font-family:Segoe UI,Arial,sans-serif;
  display:flex;justify-content:space-between;align-items:center;">
  <span style="font-weight:700;color:{BRAND_PRIMARY};">{SOFTWARE_NAME}</span>
  <span>{now}{f' · {user}' if user else ''}</span>
  <span>Sayfa <span class="pageNumber"></span> / <span class="totalPages"></span></span>
</div>
"""


def _normalize_media_relative_path(path_or_url: str) -> str:
    raw = path_or_url.split('?', 1)[0].split('#', 1)[0].lstrip('/')
    if raw.startswith('media/'):
        raw = raw[6:]
    return raw


def _read_storage_bytes(name: str) -> bytes | None:
    if not name:
        return None
    rel = _normalize_media_relative_path(name)
    try:
        from django.core.files.storage import default_storage
        if default_storage.exists(rel):
            with default_storage.open(rel, 'rb') as fh:
                return fh.read()
    except Exception:
        pass
    path = Path(settings.MEDIA_ROOT) / rel
    if path.is_file():
        return path.read_bytes()
    return None


def _image_field_data_uri(field) -> str | None:
    """ImageField / FileField içeriğini data URI olarak döner (storage uyumlu)."""
    if not field:
        return None
    try:
        name = getattr(field, 'name', '') or 'logo.png'
        raw = None
        if hasattr(field, 'open'):
            try:
                with field.open('rb') as fh:
                    raw = fh.read()
            except Exception:
                raw = None
        if not raw:
            raw = _read_storage_bytes(name)
        if not raw:
            return None
        encoded = base64.b64encode(raw).decode('ascii')
        return f'data:{_mime_for(Path(name))};base64,{encoded}'
    except Exception:
        return None


def _media_path_to_data_uri(relative_path: str) -> str | None:
    if not relative_path:
        return None
    rel = _normalize_media_relative_path(relative_path)
    raw = _read_storage_bytes(rel)
    if raw:
        encoded = base64.b64encode(raw).decode('ascii')
        return f'data:{_mime_for(Path(rel))};base64,{encoded}'
    return None


def _url_to_data_uri(url: str | None) -> str | None:
    if not url:
        return None
    if url.startswith('data:'):
        return url
    if '/media/' in url:
        return _media_path_to_data_uri(url.split('/media/', 1)[1])
    return None


def _logo_data_uri() -> str | None:
    candidates = [
        Path(settings.BASE_DIR) / "static" / "img" / "beyaz-logo.png",
        Path(settings.BASE_DIR).parent / "frontend" / "public" / "img" / "beyaz-logo.png",
        Path(settings.BASE_DIR) / "static" / "img" / "3k-logo.png",
        Path(settings.BASE_DIR).parent / "frontend" / "public" / "img" / "3k-logo.png",
    ]
    for path in candidates:
        if path.is_file():
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            return f"data:image/png;base64,{encoded}"
    return None


def _sube_banner_logo_data_uri(sube_id) -> str | None:
    """Şube login_logo → app_logo (PDF koyu banner)."""
    if not sube_id:
        return None
    try:
        from apps.sube.domain.models import Sube
        sube = Sube.objects.filter(id=sube_id).first()
    except Exception:
        return None
    if not sube:
        return None
    for field in ("login_logo", "app_logo"):
        uri = _image_field_data_uri(getattr(sube, field, None))
        if uri:
            return uri
    return None


def resolve_sube_banner_logo(
    sube_id=None,
    login_logo_url: str | None = None,
) -> str:
    """Sözleşme PDF — şube logosu; her zaman data URI döner."""
    logo = _sube_banner_logo_data_uri(sube_id)
    if not logo and login_logo_url:
        logo = _url_to_data_uri(login_logo_url)
    if not logo:
        logo = _logo_data_uri()
    return logo or ''


def _mime_for(path: Path) -> str:
    ext = path.suffix.lower()
    return {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
    }.get(ext, "image/png")


def _kurum_logo_data_uri(kurum_id, sube_id=None) -> str | None:
    """Açık zemin belge logosu: yalnızca app_logo (koyu).

    login_logo beyazdır; beyaz PDF başlığında görünmez. Öncelik:
    şube app_logo → kurum app_logo. Yoksa None (çağıran koyu 3K'ya düşer).
    """
    entities = []
    try:
        if sube_id:
            from apps.sube.domain.models import Sube
            s = Sube.objects.filter(id=sube_id).first()
            if s:
                entities.append(s)
        if kurum_id:
            from apps.kurum.domain.models import Kurum
            k = Kurum.objects.filter(id=kurum_id).first()
            if k:
                entities.append(k)
    except Exception:
        return None

    for entity in entities:
        uri = _image_field_data_uri(getattr(entity, "app_logo", None))
        if uri:
            return uri
    return None


def _login_banner_logo_data_uri(kurum_id, sube_id=None) -> str | None:
    """Koyu arka plan PDF/banner: şube login_logo öncelikli (beyaz logo)."""
    entities = []
    try:
        if sube_id:
            from apps.sube.domain.models import Sube
            s = Sube.objects.filter(id=sube_id).first()
            if s:
                entities.append(s)
        if kurum_id:
            from apps.kurum.domain.models import Kurum
            k = Kurum.objects.filter(id=kurum_id).first()
            if k:
                entities.append(k)
    except Exception:
        return None

    for entity in entities:
        for field in ("login_logo", "app_logo"):
            uri = _image_field_data_uri(getattr(entity, field, None))
            if uri:
                return uri
    return None


def resolve_login_banner_logo(
    kurum_id,
    sube_id=None,
    login_logo_url: str | None = None,
) -> str | None:
    logo = _login_banner_logo_data_uri(kurum_id, sube_id)
    if logo:
        return logo
    logo = _url_to_data_uri(login_logo_url)
    if logo:
        return logo
    return _logo_data_uri()


def _app_logo_static_data_uri() -> str | None:
    """Açık zemin belgeler için koyu 3K logosu (beyaz logo değil)."""
    candidates = [
        Path(settings.BASE_DIR).parent / "frontend" / "public" / "img" / "3k-logo.png",
        Path(settings.BASE_DIR) / "static" / "img" / "3k-logo.png",
    ]
    for path in candidates:
        if path.is_file():
            encoded = base64.b64encode(path.read_bytes()).decode("ascii")
            return f"data:image/png;base64,{encoded}"
    return _logo_data_uri()


def resolve_sube_print_logo(
    sube_id=None,
    *,
    app_logo_url: str | None = None,
    login_logo_url: str | None = None,
    login_bg: str | None = None,
    login_bg_2: str | None = None,
) -> tuple[str | None, bool, str, str]:
    """Şube yazdırma logosu: app_logo → login_logo (koyu zemin) → statik 3K.

    Returns: (data_uri, on_dark_background, bg1, bg2)
    """
    bg1 = (login_bg or "").strip() or "#1e3a5f"
    bg2 = (login_bg_2 or "").strip() or "#2d5a87"
    on_dark = False
    logo = None

    if sube_id:
        try:
            from apps.sube.domain.models import Sube
            sube = Sube.objects.filter(id=sube_id).first()
        except Exception:
            sube = None
        if sube:
            logo = _image_field_data_uri(getattr(sube, "app_logo", None))
            if not logo:
                logo = _image_field_data_uri(getattr(sube, "login_logo", None))
                if logo:
                    on_dark = True
            bg1 = (getattr(sube, "login_arkaplan_rengi", None) or "").strip() or bg1
            bg2 = (getattr(sube, "login_arkaplan_rengi_2", None) or "").strip() or bg2

    if not logo:
        logo = _url_to_data_uri(app_logo_url)
    if not logo and login_logo_url:
        logo = _url_to_data_uri(login_logo_url)
        if logo:
            on_dark = True
    if not logo:
        logo = _app_logo_static_data_uri()
        on_dark = False

    return logo, on_dark, bg1, bg2


def resolve_document_logo(
    kurum_id,
    sube_id=None,
    app_logo_url: str | None = None,
) -> str | None:
    """Açık arka plan PDF/belge: şube app_logo, yoksa koyu 3K logosu."""
    logo, _, _, _ = resolve_sube_print_logo(sube_id, app_logo_url=app_logo_url)
    if logo:
        return logo
    return _app_logo_static_data_uri()


def _resolve_logo(filters_meta: dict | None) -> str | None:
    """Açık zemin rapor başlığı: app_logo, yoksa koyu 3K. Beyaz login logosu yok."""
    meta = filters_meta or {}
    kurum_id = meta.get("kurum_id")
    sube_id = meta.get("sube_id")
    if sube_id in ("", None):
        sube_id = None
    logo = _kurum_logo_data_uri(kurum_id, sube_id)
    if logo:
        return logo
    return _app_logo_static_data_uri()


def _render_finans_tbody(rows: list[dict[str, Any]], keys: list[str], limit: int = 500) -> str:
    """Öğrenci grubu (rowspan) ve ara toplam satırlarını PDF tablosuna yazar."""
    tbody = ""
    for row in rows[:limit]:
        classes = []
        if row.get("_row_type") == "subtotal":
            classes.append("row-subtotal")
        elif row.get("_group_first"):
            classes.append("row-group-start")
        elif row.get("_omit_ogrenci"):
            classes.append("row-group-cont")
        if row.get("_group_alt"):
            classes.append("row-group-alt")
        cls = f' class="{" ".join(classes)}"' if classes else ""
        cells = []
        for k in keys:
            if k == "ogrenci_adi":
                span = int(row.get("_group_span") or 0)
                if row.get("_group_first") and span > 1:
                    cells.append(
                        f'<td rowspan="{span}" class="cell-group">{_format_cell(row.get(k))}</td>'
                    )
                    continue
                if row.get("_omit_ogrenci"):
                    continue
            cells.append(f"<td>{_format_cell(row.get(k))}</td>")
        tbody += f"<tr{cls}>{''.join(cells)}</tr>"
    return tbody


def _format_cell(value: Any) -> str:
    if value is None or value == "":
        return "—"
    if isinstance(value, float):
        return f"{value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    if isinstance(value, int) and abs(value) >= 1000:
        return f"{value:,}".replace(",", ".")
    return html.escape(str(value))


def _format_filter_label(key: str) -> str:
    labels = {
        "kurum_id": "Kurum",
        "sube_id": "Şube",
        "egitim_yili_id": "Eğitim Yılı",
        "baslangic": "Başlangıç",
        "bitis": "Bitiş",
        "mode": "Mod",
        "kaynak": "Kaynak",
        "odeme_yontemi_tipi": "Ödeme Yöntemi",
        "durum": "Durum",
    }
    return labels.get(key, key.replace("_", " ").title())


def _brand_display(kurum_ad: str | None, sube_ad: str | None = None) -> str:
    raw_parts = [p.strip() for p in (kurum_ad or '', sube_ad or '') if p and p.strip()]
    deduped: list[str] = []
    seen: set[str] = set()
    for part in raw_parts:
        key = part.casefold()
        if key in seen:
            continue
        seen.add(key)
        deduped.append(part)
    return ' · '.join(deduped)


def _logo_fallback_text(kurum_ad: str | None) -> str:
    name = (kurum_ad or '').strip()
    if not name:
        return 'K'
    words = name.split()
    if len(words) >= 2:
        return (words[0][0] + words[1][0]).upper()
    return name[:2].upper()


def build_finans_report_html(
    *,
    title: str,
    columns: list[dict[str, str]],
    rows: list[dict[str, Any]],
    filters_meta: dict[str, Any] | None = None,
    kurum_ad: str | None = None,
    summary: dict[str, Any] | None = None,
    orientation: str = "portrait",
) -> str:
    """Ödev kontrol raporu tarzında markalı HTML belgesi."""
    keys = [c["key"] for c in columns]
    labels = [c.get("label", c["key"]) for c in columns]
    logo = _resolve_logo(filters_meta)
    now = timezone.localtime(timezone.now()).strftime("%d.%m.%Y %H:%M")
    sube_ad = None
    if filters_meta:
        sube_ad = filters_meta.get('sube_ad') or filters_meta.get('sube')
    kurum = html.escape(kurum_ad or "")
    brand_line = html.escape(_brand_display(kurum_ad, sube_ad))
    footer_brand = brand_line or kurum
    logo_alt = html.escape(kurum_ad or "Kurum logosu")
    logo_fallback = html.escape(_logo_fallback_text(kurum_ad))
    page_size = "A4 landscape" if orientation == "landscape" else "A4 portrait"
    table_font = "9px" if orientation == "landscape" else "10px"
    th_font = "8px" if orientation == "landscape" else "9px"

    raporu_olusturan = ""
    if filters_meta:
        raporu_olusturan = html.escape(str(filters_meta.get("raporu_olusturan") or ""))

    _meta_skip = {
        "raporu_olusturan", "report_kind", "report_totals", "rapor_adi",
        "kurum_ad", "sube_ad", "sube", "kurum_id", "sube_id",
        "toplam", "toplam_tutar", "adet", "count", "toplam_kalan", "toplam_geciken",
    }
    filter_rows = ""
    if filters_meta:
        for fk, fv in filters_meta.items():
            if fk in _meta_skip or fv in (None, ""):
                continue
            filter_rows += (
                f'<div class="meta-item"><span class="meta-label">{html.escape(_format_filter_label(fk))}</span>'
                f'<span class="meta-value">{html.escape(str(fv))}</span></div>'
            )

    _summary_labels = {
        "toplam": "Toplam",
        "toplam_tutar": "Toplam Tutar",
        "adet": "Adet",
        "count": "Kayıt",
        "toplam_kalan": "Toplam Kalan",
        "toplam_geciken": "Toplam Geciken",
    }
    summary_html = ""
    if summary:
        chips = ""
        for sk, sv in summary.items():
            if sv in (None, ""):
                continue
            chip_label = _summary_labels.get(sk, sk.replace("_", " "))
            chips += (
                f'<div class="summary-chip">'
                f'<div class="summary-chip-label">{html.escape(chip_label)}</div>'
                f'<div class="summary-chip-value">{_format_cell(sv)}</div>'
                f"</div>"
            )
        if chips:
            summary_html = f'<div class="summary-row">{chips}</div>'

    thead = "".join(f"<th>{html.escape(lbl)}</th>" for lbl in labels)
    tbody = _render_finans_tbody(rows, keys)

    extra_note = ""
    if len(rows) > 500:
        extra_note = f'<p class="note">… ve {len(rows) - 500} satır daha (PDF\'de ilk 500 satır gösterilir)</p>'

    logo_block = (
        f'<img src="{logo}" alt="{logo_alt}" class="logo" />'
        if logo
        else f'<div class="logo-fallback">{logo_fallback}</div>'
    )

    return f"""<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <title>{html.escape(title)}</title>
  <style>
    @page {{ size: {page_size}; margin: {"10mm 8mm" if orientation == "landscape" else "14mm 12mm"}; }}
    * {{ box-sizing: border-box; }}
    body {{
      font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
      color: #1e293b;
      margin: 0;
      padding: 0;
      font-size: 11px;
      line-height: 1.45;
      background: #fff;
    }}
    .page {{
      max-width: 100%;
      padding: 0;
    }}
    .header {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
      padding-bottom: 14px;
      border-bottom: 3px solid {BRAND_PRIMARY};
      margin-bottom: 16px;
    }}
    .header-left {{ display: flex; align-items: center; gap: 12px; }}
    .logo {{ width: 56px; height: 56px; object-fit: contain; }}
    .logo-fallback {{
      width: 42px; height: 42px; border-radius: 10px;
      background: {BRAND_PRIMARY}; color: #fff;
      display: flex; align-items: center; justify-content: center;
      font-weight: 800; font-size: 14px;
    }}
    .brand-title {{ font-size: 11px; color: #64748b; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; }}
    .report-title {{ font-size: 20px; font-weight: 800; color: {BRAND_PRIMARY}; margin: 2px 0 0; }}
    .kurum-name {{ font-size: 12px; color: #475569; margin-top: 2px; }}
    .header-right {{ text-align: right; font-size: 10px; color: #94a3b8; }}
    .meta-grid {{
      display: flex; flex-wrap: wrap; gap: 8px 20px;
      background: #f8fafc; border: 1px solid #e2e8f0;
      border-radius: 10px; padding: 12px 14px; margin-bottom: 14px;
    }}
    .meta-item {{ min-width: 120px; }}
    .meta-label {{ display: block; font-size: 9px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 0.05em; }}
    .meta-value {{ font-size: 11px; font-weight: 600; color: #334155; }}
    .summary-row {{
      display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 14px;
    }}
    .summary-chip {{
      flex: 1; min-width: 120px;
      background: linear-gradient(135deg, #eff6ff 0%, #f8fafc 100%);
      border: 1px solid #bfdbfe; border-radius: 10px; padding: 10px 12px;
    }}
    .summary-chip-label {{ font-size: 9px; font-weight: 700; color: #64748b; text-transform: uppercase; }}
    .summary-chip-value {{ font-size: 14px; font-weight: 800; color: {BRAND_PRIMARY}; margin-top: 2px; }}
    table {{
      width: 100%; border-collapse: collapse; font-size: {table_font};
    }}
    thead th {{
      background: {BRAND_PRIMARY}; color: #fff;
      padding: {"6px 8px" if orientation == "landscape" else "8px 10px"}; text-align: left; font-weight: 700;
      font-size: {th_font}; text-transform: uppercase; letter-spacing: 0.04em;
    }}
    tbody td {{
      padding: {"5px 8px" if orientation == "landscape" else "7px 10px"}; border-bottom: 1px solid #e2e8f0;
      vertical-align: top;
    }}
    tbody tr:nth-child(even) {{ background: #f8fafc; }}
    tbody tr.row-group-alt td {{ background: #f8fafc; }}
    tbody tr.row-group-start td, tbody tr.row-group-cont td {{ background: #fff; }}
    tbody tr.row-group-alt.row-group-start td,
    tbody tr.row-group-alt.row-group-cont td {{ background: #f8fafc; }}
    tbody tr.row-subtotal td {{
      background: #fef2f2; font-weight: 700; color: #991b1b;
      border-top: 1px solid #fecaca;
    }}
    td.cell-group {{
      vertical-align: middle; font-weight: 700; color: #0f172a;
      border-right: 1px solid #cbd5e1; background: #fff;
    }}
    tbody tr.row-group-alt td.cell-group {{ background: #f8fafc; }}
    tbody tr:hover {{ background: #eff6ff; }}
    .footer {{
      margin-top: 18px; padding-top: 10px; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: space-between; align-items: center;
      font-size: 9px; color: #94a3b8;
    }}
    .footer-brand {{ font-weight: 700; color: {BRAND_PRIMARY}; }}
    .note {{ font-size: 10px; color: #64748b; margin-top: 8px; font-style: italic; }}
  </style>
</head>
<body>
  <div class="page">
    <div class="header">
      <div class="header-left">
        {logo_block}
        <div>
          <div class="brand-title">{brand_line or kurum}</div>
          <h1 class="report-title">{html.escape(title)}</h1>
          {f'<div class="kurum-name">{kurum}</div>' if kurum and not sube_ad else ''}
        </div>
      </div>
      <div class="header-right">
        <div>Oluşturulma</div>
        <div style="font-weight:600;color:#475569;">{now}</div>
        {f'<div style="margin-top:4px;">Raporu Oluşturan</div><div style="font-weight:600;color:#475569;">{raporu_olusturan}</div>' if raporu_olusturan else ''}
        <div style="margin-top:4px;">Toplam Kayıt</div>
        <div style="font-weight:600;color:#475569;">{len(rows)}</div>
      </div>
    </div>
    {f'<div class="meta-grid">{filter_rows}</div>' if filter_rows else ''}
    {summary_html}
    <table>
      <thead><tr>{thead}</tr></thead>
      <tbody>{tbody or '<tr><td colspan="' + str(len(labels)) + '">Kayıt bulunamadı</td></tr>'}</tbody>
    </table>
    {extra_note}
    <div class="footer">
      <span class="footer-brand">{footer_brand}</span>
      <span>{len(rows)} kayıt</span>
    </div>
  </div>
</body>
</html>"""
