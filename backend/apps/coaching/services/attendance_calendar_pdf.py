"""Öğrenci devamsızlık takvimi PDF — modern kurumsal 3K Kampüs tasarımı (ay ay)."""
from __future__ import annotations

import base64
import calendar
import html
import re
from datetime import date
from pathlib import Path
from typing import Any

from django.utils import timezone

MONTHS_TR = (
    '',
    'Ocak',
    'Şubat',
    'Mart',
    'Nisan',
    'Mayıs',
    'Haziran',
    'Temmuz',
    'Ağustos',
    'Eylül',
    'Ekim',
    'Kasım',
    'Aralık',
)
WEEKDAYS_TR = ('Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz')


def _logo_data_uri() -> str:
    candidates = [
        Path(__file__).resolve().parents[3] / 'static' / 'img' / 'beyaz-logo.png',
        Path(__file__).resolve().parents[4] / 'frontend' / 'public' / 'img' / 'beyaz-logo.png',
    ]
    for path in candidates:
        if path.is_file():
            encoded = base64.b64encode(path.read_bytes()).decode('ascii')
            return f'data:image/png;base64,{encoded}'
    return ''


def attendance_calendar_filename(student_name: str) -> str:
    slug = re.sub(r'[^\w\-]+', '-', (student_name or '').strip(), flags=re.UNICODE).strip('-')
    return f'{slug or "ogrenci"}-devamsizlik.pdf'


def _fmt(day: date) -> str:
    return f'{day.day} {MONTHS_TR[day.month]} {day.year}'


def _months(start: date, end: date):
    year, month = start.year, start.month
    while (year, month) <= (end.year, end.month):
        yield year, month
        month += 1
        if month == 13:
            month = 1
            year += 1


def _mark_line(mark: dict[str, Any]) -> str:
    if mark.get('source') == 'library':
        label = 'Kütüphane'
        period = (mark.get('period_label') or '').strip()
        return f'{label} · {period}' if period else label
    return 'Sınıf'


def _day_note(row: dict[str, Any] | None) -> tuple[str, str, str]:
    if not row:
        return '', '', ''
    if row.get('absent'):
        kind, label = 'absent', 'Gelmedi'
    elif row.get('partial'):
        kind, label = 'partial', 'Kısmi'
    elif row.get('late'):
        kind, label = 'late', 'Geç'
    elif row.get('exit'):
        kind, label = 'exit', 'Çıkış'
    elif row.get('excused'):
        return 'excused', 'İzinli', ''
    elif row.get('attended') or row.get('state') == 'present':
        return 'present', 'Var', ''
    else:
        return '', '', ''
    lines: list[str] = []
    for mark in row.get('marks') or []:
        source = _mark_line(mark)
        match_status = 'absent' if kind == 'partial' else kind
        if mark.get('status') == match_status and kind != 'exit' and source not in lines:
            lines.append(source)
        if exit_time := mark.get('exit_time'):
            text = f'Çıkış {exit_time} · {source}'
            if text not in lines:
                lines.append(text)
    return kind, label, '<br>'.join(html.escape(line) for line in lines)


def calendar_stat_counts(payload: dict[str, Any]) -> tuple[int, int]:
    """PDF başlığındaki gelmedi / geç sayıları. Aynı gün hem geç hem gelmedi ise gelmedi sayılır."""
    by_date = {row.get('date'): row for row in payload.get('days') or []}
    absent = sum(1 for row in by_date.values() if row.get('absent'))
    late = sum(1 for row in by_date.values() if row.get('late') and not row.get('absent'))
    return absent, late


def _extended_counts(payload: dict[str, Any]) -> dict[str, Any]:
    rows = list((payload.get('days') or []))
    absent, late = calendar_stat_counts(payload)
    exit_count = sum(1 for row in rows if row.get('exit'))
    excused_count = sum(1 for row in rows if row.get('excused'))
    partial_count = sum(1 for row in rows if row.get('partial'))
    present_count = sum(
        1 for row in rows
        if (row.get('attended') or row.get('state') == 'present')
        and not row.get('absent')
        and not row.get('partial')
    )
    denom = max(0, present_count + absent + partial_count)
    rate = round((present_count / denom) * 100, 1) if denom > 0 else None
    return {
        'absent': absent,
        'late': late,
        'exit': exit_count,
        'excused': excused_count,
        'partial': partial_count,
        'present': present_count,
        'rate': rate,
    }


def build_attendance_calendar_html(payload: dict[str, Any], start: date, end: date) -> str:
    if end < start:
        start, end = end, start
    by_date = {row.get('date'): row for row in payload.get('days') or []}
    student = html.escape(payload.get('student_name') or 'Öğrenci')
    raw_sinif = (payload.get('sinif_name') or '').strip()
    sinif = html.escape(raw_sinif) if raw_sinif else ''
    coach = html.escape(payload.get('coach_name') or 'Koç yok')
    library_name = html.escape(payload.get('library_name') or '')
    library_seat = html.escape(payload.get('library_seat') or '')
    stats = _extended_counts(payload)
    rate_text = f'%{stats["rate"]:.1f}'.replace('.', ',') if stats['rate'] is not None else '—'
    rate_bar = f'{stats["rate"]:.1f}' if stats['rate'] is not None else '0'
    rate_tone = (
        'good' if (stats['rate'] is None or stats['rate'] >= 90)
        else 'warn' if stats['rate'] >= 80
        else 'bad'
    )
    report_date = _fmt(timezone.localdate())
    month_list = list(_months(start, end))
    total_pages = max(1, len(month_list))

    meta_chips = []
    if sinif:
        meta_chips.append(f'<span class="chip">{sinif}</span>')
    if library_name:
        lib_label = f'{library_name} · {library_seat}' if library_seat else library_name
        meta_chips.append(f'<span class="chip">{lib_label}</span>')
    meta_chips.append(f'<span class="chip">Koç: {coach}</span>')

    logo_uri = _logo_data_uri()
    logo_html = f'<div class="logo-box"><img src="{logo_uri}" alt="3K Kampüs" /></div>' if logo_uri else ''

    legend_html = (
        '<div class="legend">'
        '<span><i class="dot is-present"></i>Var</span>'
        '<span><i class="dot is-late"></i>Geç</span>'
        '<span><i class="dot is-absent"></i>Gelmedi</span>'
        '<span><i class="dot is-partial"></i>Kısmi</span>'
        '<span><i class="dot is-exit"></i>Erken çıkış</span>'
        '<span><i class="dot is-excused"></i>İzinli</span>'
        '</div>'
    )

    months_html: list[str] = []
    cal = calendar.Calendar(firstweekday=0)
    for index, (year, month) in enumerate(month_list):
        m_absent = 0
        m_late = 0
        m_present = 0
        weeks = []
        for week in cal.monthdatescalendar(year, month):
            cells = []
            for wd_idx, day in enumerate(week):
                is_weekend = wd_idx >= 5
                if day.month != month:
                    cells.append('<td class="pad"></td>')
                    continue
                in_range = start <= day <= end
                row = by_date.get(day.isoformat()) if in_range else None
                kind, label, source = _day_note(row)
                if kind in {'absent', 'partial'}:
                    m_absent += 1
                elif kind == 'late':
                    m_late += 1
                    m_present += 1
                elif kind in {'present', 'exit'}:
                    m_present += 1

                classes = 'day'
                if not in_range:
                    classes += ' muted'
                elif kind:
                    classes += f' is-{kind}'

                note = ''
                if label:
                    note = f'<div class="tag">{html.escape(label)}</div>'
                    if source:
                        note += f'<div class="src">{source}</div>'
                cells.append(
                    f'<td class="{classes}"><div class="num-row"><span class="num">{day.day}</span></div>{note}</td>'
                )
            weeks.append(f'<tr>{"".join(cells)}</tr>')

        m_pills = []
        if m_absent:
            m_pills.append(f'<span class="mpill bad">{m_absent} yok/kısmi</span>')
        if m_late:
            m_pills.append(f'<span class="mpill warn">{m_late} geç</span>')
        if m_present:
            m_pills.append(f'<span class="mpill good">{m_present} var</span>')

        page_footer = (
            f'<footer class="pfoot">'
            f'<span>3K Kampüs LMS · Öğrenci Devamsızlık Takvimi · {student}</span>'
            f'<span>Sayfa {index + 1} / {total_pages} · {html.escape(report_date)}</span>'
            f'</footer>'
        )
        break_cls = ' break' if index else ''
        page_head = (
            f'<div class="sub-banner">'
            f'<strong>{student}</strong>'
            + (f' · {sinif}' if sinif else '')
            + f' · {html.escape(_fmt(start))} – {html.escape(_fmt(end))}'
            f'</div>'
            if index
            else ''
        )
        months_html.append(
            f'<section class="month{break_cls}">'
            f'{page_head}'
            f'<div class="month-head">'
            f'<h2>{MONTHS_TR[month]} {year}</h2>'
            f'<div class="mpills">{"".join(m_pills) or f"<span>{student}</span>"}</div>'
            f'</div>'
            f'<div class="cal-wrap"><table class="cal"><thead><tr>'
            + ''.join(
                f'<th class="{"wk" if i >= 5 else ""}">{name}</th>'
                for i, name in enumerate(WEEKDAYS_TR)
            )
            + f'</tr></thead><tbody>{"".join(weeks)}</tbody></table></div>'
            f'{page_footer}'
            f'</section>'
        )

    return f"""<!DOCTYPE html>
<html lang="tr"><head><meta charset="utf-8"><title>Devamsızlık Takvimi — {student}</title>
<style>
  @page {{ size: A4; margin: 11mm 12mm; }}
  * {{ box-sizing: border-box; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }}
  body {{
    margin: 0;
    font-family: Inter, -apple-system, 'Segoe UI', Roboto, Arial, Helvetica, sans-serif;
    color: #0f1b2d;
    background: #ffffff;
  }}

  /* ---------- Corporate Hero Header ---------- */
  header {{
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 18px;
    padding: 20px 22px;
    border-radius: 18px;
    background: linear-gradient(135deg, #003560 0%, #0061a6 55%, #0b84d9 100%);
    color: #ffffff;
    overflow: hidden;
  }}
  header::after {{
    content: '';
    position: absolute;
    right: -46px;
    top: -54px;
    width: 190px;
    height: 190px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.08);
    pointer-events: none;
  }}
  .brand {{ display: flex; align-items: center; gap: 15px; min-width: 0; position: relative; z-index: 1; }}
  .logo-box {{
    padding-right: 15px;
    border-right: 1px solid rgba(255, 255, 255, 0.24);
    flex-shrink: 0;
  }}
  .logo-box img {{ height: 42px; width: auto; display: block; }}
  .kicker {{
    margin: 0 0 5px;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: .14em;
    text-transform: uppercase;
    color: rgba(226, 238, 250, 0.88);
  }}
  h1 {{ margin: 0; font-size: 22px; line-height: 1.1; font-weight: 800; letter-spacing: -0.025em; }}
  .chips {{ display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; }}
  .chip {{
    display: inline-block;
    padding: 3px 8px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.14);
    border: 1px solid rgba(255, 255, 255, 0.18);
    font-size: 10px;
    font-weight: 600;
    color: #f8fafc;
  }}
  .aside {{ text-align: right; position: relative; z-index: 1; flex-shrink: 0; }}
  .range {{
    display: inline-block;
    margin: 0;
    padding: 5px 11px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.16);
    border: 1px solid rgba(255, 255, 255, 0.24);
    font-size: 10.5px;
    font-weight: 700;
    color: #ffffff;
    white-space: nowrap;
  }}
  .stamp {{ margin: 6px 0 0; font-size: 9.5px; color: rgba(226, 238, 250, 0.82); }}

  /* ---------- KPI Strip ---------- */
  .kpi-row {{
    display: grid;
    grid-template-columns: 1.25fr 1fr 1fr 1fr;
    gap: 9px;
    margin-top: 12px;
  }}
  .kpi {{
    padding: 11px 13px;
    border-radius: 13px;
    border: 1px solid #e2e8f0;
    background: #f8fafc;
  }}
  .kpi span {{
    display: block;
    font-size: 9px;
    font-weight: 700;
    letter-spacing: .07em;
    text-transform: uppercase;
    color: #64748b;
  }}
  .kpi b {{
    display: block;
    margin-top: 3px;
    font-size: 21px;
    line-height: 1.05;
    font-weight: 800;
    letter-spacing: -0.03em;
    font-variant-numeric: tabular-nums;
  }}
  .kpi small {{ display: block; margin-top: 3px; font-size: 9px; color: #64748b; font-weight: 600; }}
  .kpi.rate {{ background: #f0f7fc; border-color: #cfe4f5; }}
  .kpi.rate.good b {{ color: #047857; }}
  .kpi.rate.warn b {{ color: #b45309; }}
  .kpi.rate.bad b {{ color: #be123c; }}
  .kpi-bar {{ height: 5px; margin-top: 6px; border-radius: 999px; background: #dbeafe; overflow: hidden; }}
  .kpi-bar i {{ display: block; height: 100%; border-radius: inherit; background: #0061a6; }}
  .kpi.absent {{ background: #fff1f2; border-color: #fecdd3; }}
  .kpi.absent b {{ color: #be123c; }}
  .kpi.late {{ background: #fffbeb; border-color: #fde68a; }}
  .kpi.late b {{ color: #b45309; }}
  .kpi.info {{ background: #f5f3ff; border-color: #ddd6fe; }}
  .kpi.info b {{ color: #6d28d9; }}

  /* ---------- Legend ---------- */
  .legend {{
    display: flex;
    flex-wrap: wrap;
    gap: 8px 14px;
    margin-top: 11px;
    padding: 7px 12px;
    border-radius: 10px;
    background: #f8fafc;
    border: 1px solid #eef2f6;
    font-size: 9.5px;
    font-weight: 650;
    color: #475569;
  }}
  .legend > span {{ display: inline-flex; align-items: center; gap: 5px; }}
  .dot {{ display: inline-block; width: 8px; height: 8px; border-radius: 3px; }}
  .dot.is-present {{ background: #22c55e; }}
  .dot.is-late {{ background: #f59e0b; }}
  .dot.is-absent {{ background: #ef4444; }}
  .dot.is-partial {{ background: #fb923c; }}
  .dot.is-exit {{ background: #38bdf8; }}
  .dot.is-excused {{ background: #8b5cf6; }}

  /* ---------- Month Sections ---------- */
  .month {{ margin-top: 14px; }}
  .month.break {{ break-before: page; page-break-before: always; margin-top: 0; }}
  .sub-banner {{
    margin-bottom: 10px;
    padding: 7px 12px;
    border-radius: 10px;
    background: #f0f7fc;
    border-left: 3.5px solid #0061a6;
    font-size: 10.5px;
    color: #334155;
  }}
  .month-head {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
    margin: 0 2px 8px;
  }}
  .month-head h2 {{
    margin: 0;
    font-size: 17px;
    font-weight: 800;
    letter-spacing: -0.025em;
    color: #0f1b2d;
  }}
  .mpills {{ display: flex; gap: 5px; flex-wrap: wrap; }}
  .mpill {{
    display: inline-block;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 9.5px;
    font-weight: 700;
  }}
  .mpill.bad {{ background: #ffe4e6; color: #be123c; }}
  .mpill.warn {{ background: #fef3c7; color: #b45309; }}
  .mpill.good {{ background: #dcfce7; color: #166534; }}

  .cal-wrap {{
    border: 1px solid #e2e8f0;
    border-radius: 14px;
    overflow: hidden;
    background: #ffffff;
  }}
  table.cal {{ width: 100%; border-collapse: collapse; table-layout: fixed; }}
  th {{
    padding: 8px 6px;
    background: #0061a6;
    color: #ffffff;
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: .09em;
    text-transform: uppercase;
    text-align: left;
  }}
  th.wk {{ background: #004e87; }}
  th + th {{ border-left: 1px solid rgba(255, 255, 255, 0.14); }}
  td {{
    height: 88px;
    vertical-align: top;
    padding: 6px 7px;
    border-top: 1px solid #e8eef5;
    border-left: 1px solid #e8eef5;
    background: #ffffff;
  }}
  tr td:nth-child(6), tr td:nth-child(7) {{ background: #fafcff; }}
  tr td:first-child {{ border-left: 0; }}
  td.pad {{ background: #f8fafc !important; }}
  td.muted {{ background: #f8fafc !important; color: #cbd5e1; }}
  td.is-present {{ background: #f0fdf4 !important; }}
  td.is-absent {{ background: #fff1f2 !important; box-shadow: inset 3px 0 0 #e11d48; }}
  td.is-partial {{ background: #fff7ed !important; box-shadow: inset 3px 0 0 #ea580c; }}
  td.is-late {{ background: #fffbeb !important; box-shadow: inset 3px 0 0 #d97706; }}
  td.is-exit {{ background: #eff6ff !important; box-shadow: inset 3px 0 0 #0284c7; }}
  td.is-excused {{ background: #f5f3ff !important; box-shadow: inset 3px 0 0 #7c3aed; }}

  .num-row {{ display: flex; align-items: center; justify-content: space-between; }}
  .num {{ font-size: 11.5px; font-weight: 800; color: #0f172a; }}
  td.muted .num {{ color: #cbd5e1; font-weight: 600; }}
  .tag {{
    display: inline-block;
    margin-top: 5px;
    padding: 2px 6px;
    border-radius: 999px;
    font-size: 9px;
    font-weight: 800;
    letter-spacing: 0.01em;
  }}
  td.is-present .tag {{ background: #dcfce7; color: #166534; }}
  td.is-absent .tag {{ background: #ffe4e6; color: #be123c; }}
  td.is-partial .tag {{ background: #ffedd5; color: #c2410c; }}
  td.is-late .tag {{ background: #fef3c7; color: #92400e; }}
  td.is-exit .tag {{ background: #dbeafe; color: #1d4ed8; }}
  td.is-excused .tag {{ background: #ede9fe; color: #6d28d9; }}
  .src {{ margin-top: 3px; font-size: 7.8px; line-height: 1.35; color: #475569; }}

  .pfoot {{
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-top: 10px;
    padding-top: 7px;
    border-top: 1px solid #e2e8f0;
    font-size: 8.5px;
    color: #94a3b8;
    font-weight: 600;
  }}
</style></head>
<body>
  <header>
    <div class="brand">
      {logo_html}
      <div>
        <p class="kicker">Devamsızlık ve Katılım Raporu</p>
        <h1>{student}</h1>
        <div class="chips">{''.join(meta_chips)}</div>
      </div>
    </div>
    <div class="aside">
      <p class="range">{html.escape(_fmt(start))} – {html.escape(_fmt(end))}</p>
      <p class="stamp">Rapor tarihi: {html.escape(report_date)}</p>
    </div>
  </header>

  <section class="kpi-row">
    <div class="kpi rate {rate_tone}">
      <span>Katılım Oranı</span>
      <b>{rate_text}</b>
      <div class="kpi-bar"><i style="width:{rate_bar}%"></i></div>
    </div>
    <div class="kpi absent">
      <span>Gelmedi</span>
      <b>{stats['absent']}</b>
      <small>{stats['partial']} kısmi devamsız gün</small>
    </div>
    <div class="kpi late">
      <span>Geç Geldi</span>
      <b>{stats['late']}</b>
      <small>{stats['present']} devam günü</small>
    </div>
    <div class="kpi info">
      <span>Çıkış / İzinli</span>
      <b>{stats['exit']} / {stats['excused']}</b>
      <small>Erken çıkış · İzinli gün</small>
    </div>
  </section>

  {legend_html}
  {''.join(months_html)}
</body></html>"""


def render_attendance_calendar_pdf(payload: dict[str, Any], start: date, end: date) -> bytes:
    from apps.communication.application.html_to_pdf import render_html_to_pdf

    return render_html_to_pdf(build_attendance_calendar_html(payload, start, end), css_page_size=True)
