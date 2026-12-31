"""3K Kampüs Personel Belgeleri — ortak kurumsal PDF tasarım sistemi.

Beyaz antetli, #0061a6 mimari vurgulu, ince çizgili editoryal A4 belge dili.
Sözleşme, tekil bordro, toplu bordro listesi ve ödeme geçmişi PDF'leri bu
ortak tema yardımcılarını kullanır.
"""
from __future__ import annotations

import base64
import html
import mimetypes
from datetime import date, datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

from apps.finans.application.export.report_html_template import _kurum_logo_data_uri
from shared.export import style_manager as sm

BRAND = '#0061a6'
BRAND_DARK = '#004b82'
BRAND_SOFT = '#eef6fc'
BRAND_BORDER = '#bfdbfe'
INK = '#0f172a'
INK_2 = '#334155'
MUTED = '#64748b'
LINE = '#e2e8f0'
LINE_STRONG = '#cbd5e1'
SURFACE = '#f8fafc'
SURFACE_ALT = '#f1f5f9'
GOOD = '#047857'
GOOD_BG = '#ecfdf5'
GOOD_BORDER = '#a7f3d0'
WARN = '#b45309'
WARN_BG = '#fffbeb'
WARN_BORDER = '#fde68a'
DANGER = '#b91c1c'
DANGER_BG = '#fef2f2'
DANGER_BORDER = '#fecaca'

_MONEY_TRANS = str.maketrans(',.', '.,')


def esc(value: Any, *, fallback: str = '—') -> str:
    if value is None or value == '':
        return fallback
    return html.escape(str(value))


def fmt_tl(amount: Any, *, fixed: bool = False, suffix: str = '₺') -> str:
    try:
        value = Decimal(str(amount or 0)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError):
        value = Decimal('0')
    digits = 2 if fixed or value != value.to_integral_value() else 0
    text = f'{value:,.{digits}f}'.translate(_MONEY_TRANS)
    return f'{text} {suffix}' if suffix else text


def fmt_gun(value: Any) -> str:
    if value in (None, ''):
        return '—'
    try:
        n = Decimal(str(value).replace(',', '.'))
    except Exception:
        return esc(value)
    if n == n.to_integral_value():
        return str(int(n))
    return f'{n.quantize(Decimal("0.1"))}'.replace('.', ',')


def fmt_tarih(value: Any) -> str:
    if not value:
        return '—'
    if isinstance(value, (datetime, date)):
        return value.strftime('%d.%m.%Y')
    try:
        return datetime.fromisoformat(str(value)[:10]).strftime('%d.%m.%Y')
    except ValueError:
        return esc(value)


def fmt_iban(raw: str | None) -> str:
    compact = ''.join((raw or '').upper().split())
    if not compact:
        return ''
    return ' '.join(compact[i:i + 4] for i in range(0, len(compact), 4))


def resolve_light_logo_data_uri(kurum_id=None, sube_id=None) -> str:
    """Açık zemin antet logosu: şube/kurum app_logo → koyu 3K logosu."""
    uri = _kurum_logo_data_uri(kurum_id, sube_id=sube_id)
    if uri:
        return uri
    path = sm.resolve_logo_path()
    if path is not None:
        try:
            mime, _ = mimetypes.guess_type(str(path))
            data = base64.b64encode(path.read_bytes()).decode('ascii')
            return f'data:{mime or "image/png"};base64,{data}'
        except Exception:
            pass
    return ''


def status_pill_html(label: str, tone: str = 'neutral') -> str:
    safe_tone = tone if tone in ('good', 'warn', 'danger', 'brand', 'neutral') else 'neutral'
    return f'<span class="pill pill-{safe_tone}">{esc(label)}</span>'


def render_letterhead(
    *,
    eyebrow: str,
    title: str,
    subtitle: str = '',
    kurum_id=None,
    sube_id=None,
    badge_lines: list[tuple[str, str]] | None = None,
    primary_badge: tuple[str, str] | None = None,
) -> str:
    logo_uri = resolve_light_logo_data_uri(kurum_id, sube_id=sube_id)
    logo_html = (
        f'<img src="{logo_uri}" alt="3K Kampüs" class="lh-logo" />'
        if logo_uri
        else '<div class="lh-logo-mark">3K</div>'
    )

    badge_html = ''
    if primary_badge or badge_lines:
        rows = []
        if primary_badge:
            lbl, val = primary_badge
            rows.append(
                f'<div class="lh-badge-main">'
                f'<span class="lh-badge-lbl">{esc(lbl)}</span>'
                f'<strong class="lh-badge-val">{esc(val)}</strong>'
                f'</div>'
            )
        for lbl, val in (badge_lines or []):
            rows.append(
                f'<div class="lh-badge-row">'
                f'<span>{esc(lbl)}</span><strong>{esc(val)}</strong>'
                f'</div>'
            )
        badge_html = f'<aside class="lh-badge">{"".join(rows)}</aside>'

    sub_html = f'<p class="lh-sub">{esc(subtitle)}</p>' if subtitle else ''
    return f'''
    <header class="lh">
      <div class="lh-left">
        {logo_html}
        <div class="lh-titles">
          <div class="lh-eyebrow">{esc(eyebrow)}</div>
          <h1 class="lh-title">{esc(title)}</h1>
          {sub_html}
        </div>
      </div>
      {badge_html}
    </header>
    <div class="lh-rule"></div>'''


def base_doc_css(*, orientation: str = 'portrait', margin: str = '9mm 10mm 13mm 10mm') -> str:
    page_size = 'A4 landscape' if orientation == 'landscape' else 'A4 portrait'
    max_w = '277mm' if orientation == 'landscape' else '190mm'
    return f'''
  @page {{ size: {page_size}; margin: {margin}; }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: #fff; color: {INK}; }}
  body {{
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, sans-serif;
    font-size: 8.1pt;
    line-height: 1.32;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}
  .doc {{ max-width: {max_w}; margin: 0 auto; }}
  .page-break {{ page-break-before: always; break-before: page; }}

  /* Editoryal beyaz antet */
  .lh {{
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 14px;
    padding-bottom: 8px;
  }}
  .lh-left {{
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }}
  .lh-logo {{
    height: 36px;
    width: auto;
    max-width: 112px;
    object-fit: contain;
    flex-shrink: 0;
  }}
  .lh-logo-mark {{
    width: 36px;
    height: 36px;
    border-radius: 8px;
    background: {BRAND};
    color: #fff;
    display: grid;
    place-items: center;
    font-weight: 800;
    font-size: 12pt;
    flex-shrink: 0;
  }}
  .lh-titles {{ min-width: 0; }}
  .lh-eyebrow {{
    font-size: 6.8pt;
    font-weight: 700;
    letter-spacing: 0.09em;
    text-transform: uppercase;
    color: {BRAND};
    margin-bottom: 2px;
  }}
  .lh-title {{
    margin: 0;
    font-size: 13.5pt;
    font-weight: 800;
    letter-spacing: -0.02em;
    color: {INK};
    line-height: 1.15;
  }}
  .lh-sub {{
    margin: 2px 0 0;
    font-size: 7.4pt;
    color: {MUTED};
  }}
  .lh-badge {{
    flex-shrink: 0;
    min-width: 156px;
    padding: 6px 10px;
    border: 1px solid {LINE};
    border-top: 2.5px solid {BRAND};
    border-radius: 4px;
    background: {SURFACE};
    text-align: right;
  }}
  .lh-badge-main {{
    display: flex;
    flex-direction: column;
    gap: 1px;
    margin-bottom: 3px;
  }}
  .lh-badge-lbl {{
    font-size: 6.2pt;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: {MUTED};
  }}
  .lh-badge-val {{
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 9.2pt;
    font-weight: 700;
    color: {INK};
    letter-spacing: 0.02em;
  }}
  .lh-badge-row {{
    display: flex;
    justify-content: space-between;
    gap: 10px;
    font-size: 6.7pt;
    color: {MUTED};
    border-top: 1px solid {LINE};
    padding-top: 2px;
    margin-top: 2px;
  }}
  .lh-badge-row strong {{
    color: {INK_2};
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-weight: 600;
  }}
  .lh-rule {{
    height: 2px;
    margin-bottom: 9px;
    background: linear-gradient(90deg, {BRAND} 0 116px, {LINE_STRONG} 116px 100%);
  }}

  /* Bölüm başlığı */
  section {{ margin: 0 0 8px; }}
  .sec-head {{
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 10px;
    margin: 0 0 4px;
    padding-bottom: 2.5px;
    border-bottom: 1px solid {LINE};
  }}
  .sec-head h2 {{
    margin: 0;
    font-size: 7.2pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: {BRAND};
  }}
  .sec-head span {{
    font-size: 6.9pt;
    color: {MUTED};
  }}

  /* Durum rozetleri */
  .pill {{
    display: inline-block;
    padding: 1.5px 6px;
    border-radius: 999px;
    font-size: 6.6pt;
    font-weight: 700;
    border: 1px solid transparent;
    white-space: nowrap;
  }}
  .pill-good {{ color: {GOOD}; background: {GOOD_BG}; border-color: {GOOD_BORDER}; }}
  .pill-warn {{ color: {WARN}; background: {WARN_BG}; border-color: {WARN_BORDER}; }}
  .pill-danger {{ color: {DANGER}; background: {DANGER_BG}; border-color: {DANGER_BORDER}; }}
  .pill-brand {{ color: {BRAND}; background: {BRAND_SOFT}; border-color: {BRAND_BORDER}; }}
  .pill-neutral {{ color: {INK_2}; background: {SURFACE_ALT}; border-color: {LINE_STRONG}; }}

  /* KPI şeridi */
  .kpis {{
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 7px;
  }}
  .kpi {{
    border: 1px solid {LINE};
    border-radius: 6px;
    padding: 6px 9px;
    background: #fff;
  }}
  .kpi.is-accent {{
    background: {BRAND_SOFT};
    border-color: {BRAND_BORDER};
  }}
  .kpi.is-good {{
    background: {GOOD_BG};
    border-color: {GOOD_BORDER};
  }}
  .kpi.is-warn {{
    background: {WARN_BG};
    border-color: {WARN_BORDER};
  }}
  .kpi-lbl {{
    font-size: 6.3pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: {MUTED};
    margin-bottom: 2px;
  }}
  .kpi-val {{
    font-size: 10pt;
    font-weight: 800;
    color: {INK};
    font-variant-numeric: tabular-nums;
    line-height: 1.2;
  }}
  .kpi.is-accent .kpi-val {{ color: {BRAND}; }}
  .kpi.is-good .kpi-val {{ color: {GOOD}; }}
  .kpi.is-warn .kpi-val {{ color: {WARN}; }}
  .kpi-sub {{
    font-size: 6.6pt;
    color: {MUTED};
    margin-top: 1px;
  }}

  /* İki sütun bilgi blokları */
  .party-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 9px;
  }}
  .party-card {{
    background: {SURFACE};
    border: 1px solid {LINE};
    border-left: 3px solid {BRAND};
    border-radius: 5px;
    padding: 6px 9px;
  }}
  .party-card.is-secondary {{ border-left-color: #475569; }}
  .col-head {{
    font-size: 6.5pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: {MUTED};
    margin-bottom: 3.5px;
  }}
  .kv-list {{
    width: 100%;
    border-collapse: collapse;
    font-size: 7.7pt;
  }}
  .kv-list th {{
    width: 34%;
    text-align: left;
    font-weight: 500;
    color: {MUTED};
    padding: 1.4px 6px 1.4px 0;
    vertical-align: top;
  }}
  .kv-list td {{
    text-align: left;
    font-weight: 600;
    color: {INK};
    padding: 1.4px 0;
    vertical-align: top;
  }}
  .mono {{
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 7.3pt;
    letter-spacing: 0.015em;
  }}

  /* İnce bilgi şeridi */
  .meta-strip {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 12px;
    margin-top: 5px;
    padding: 4px 8px;
    border: 1px solid {LINE};
    border-radius: 5px;
    background: {SURFACE};
    font-size: 7.2pt;
    color: {INK_2};
  }}
  .meta-strip strong {{ color: {INK}; font-weight: 700; }}

  /* Editoryal veri tablosu */
  table.ledger {{
    width: 100%;
    border-collapse: collapse;
    font-size: 7.5pt;
  }}
  table.ledger thead {{ display: table-header-group; }}
  table.ledger tr {{ break-inside: avoid; page-break-inside: avoid; }}
  table.ledger th {{
    background: {SURFACE_ALT};
    color: {INK};
    font-size: 6.4pt;
    font-weight: 800;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    text-align: left;
    padding: 4px 6px;
    border-top: 1px solid {LINE_STRONG};
    border-bottom: 1.8px solid {BRAND};
    white-space: nowrap;
  }}
  table.ledger td {{
    padding: 2.8px 6px;
    border-bottom: 1px solid {LINE};
    vertical-align: top;
  }}
  table.ledger tbody tr:nth-child(even) td {{ background: #fafcfe; }}
  table.ledger .n {{
    text-align: right;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    white-space: nowrap;
  }}
  table.ledger .c {{ text-align: center; }}
  table.ledger .m {{ color: {MUTED}; }}
  table.ledger tfoot td {{
    background: {BRAND_SOFT};
    color: {INK};
    font-weight: 800;
    border-top: 1.5px solid {BRAND};
    border-bottom: 1px solid {BRAND_BORDER};
    padding: 4px 6px;
  }}
  table.ledger tfoot td.is-good {{ background: {GOOD_BG}; border-top-color: {GOOD}; color: {GOOD}; }}
  table.ledger tfoot td.is-warn {{ background: {WARN_BG}; border-top-color: {WARN}; color: {WARN}; }}
  table.ledger tfoot td.is-danger {{ background: {DANGER_BG}; border-top-color: {DANGER}; color: {DANGER}; }}

  /* Uyarı / Not kutuları */
  .callout {{
    border: 1px solid {WARN_BORDER};
    border-left: 3px solid {WARN};
    background: {WARN_BG};
    color: #78350f;
    padding: 5px 9px;
    border-radius: 5px;
    font-size: 7.5pt;
    font-weight: 600;
    margin: 0 0 8px;
  }}
  .note-box {{
    margin: 0;
    padding: 5px 9px;
    border-radius: 5px;
    border: 1px solid {LINE};
    background: {SURFACE};
    font-size: 7.4pt;
    color: {INK_2};
  }}
  .empty {{ margin: 0; font-size: 7.5pt; color: {MUTED}; font-style: italic; }}

  /* İmzalar */
  .signs {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 36px;
    margin-top: 16px;
    break-inside: avoid;
    page-break-inside: avoid;
  }}
  .sign {{
    border-top: 1.5px solid {INK_2};
    padding-top: 4px;
    min-height: 40px;
  }}
  .sign strong {{ display: block; font-size: 8pt; font-weight: 700; color: {INK}; }}
  .sign span {{ display: block; font-size: 6.9pt; color: {MUTED}; margin-top: 1.5px; }}
'''
