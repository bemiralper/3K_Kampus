"""Kaynak Analizleri — Kurumsal biçimli Excel (.xlsx) dışa aktarma."""
from __future__ import annotations

from io import BytesIO

from django.utils import timezone

from apps.resources.application import analytics as A
from apps.resources.application.analytics_pdf import (
    MONTHS_TR,
    REPORT_TITLES,
    _filter_chips,
    _resolve_branding,
    normalize_report_type,
)


def _fmt_month(ym: str | None) -> str:
    raw = str(ym or '').strip()
    if len(raw) == 7 and raw[4] == '-':
        try:
            idx = int(raw[5:7]) - 1
            if 0 <= idx < 12:
                return f'{MONTHS_TR[idx]} {raw[:4]}'
        except ValueError:
            pass
    return raw or '—'


def _write_sheet(ws, title: str, headers: list[str], rows: list[list], *, meta_lines: list[str] | None = None):
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter

    navy_fill = PatternFill(start_color='0B2545', end_color='0B2545', fill_type='solid')
    head_fill = PatternFill(start_color='0262A7', end_color='0262A7', fill_type='solid')
    zebra_fill = PatternFill(start_color='F4F7FB', end_color='F4F7FB', fill_type='solid')
    thin_side = Side(style='thin', color='DCE4EE')
    border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    ncols = max(1, len(headers))
    last_col = get_column_letter(ncols)

    ws.merge_cells(f'A1:{last_col}1')
    tcell = ws['A1']
    tcell.value = title
    tcell.font = Font(name='Calibri', size=14, bold=True, color='FFFFFF')
    tcell.fill = navy_fill
    tcell.alignment = Alignment(horizontal='left', vertical='center', indent=1)
    ws.row_dimensions[1].height = 28

    row_cursor = 2
    for line in (meta_lines or []):
        ws.merge_cells(f'A{row_cursor}:{last_col}{row_cursor}')
        mc = ws[f'A{row_cursor}']
        mc.value = line
        mc.font = Font(name='Calibri', size=9.5, italic=True, color='475569')
        mc.alignment = Alignment(horizontal='left', vertical='center', indent=1)
        ws.row_dimensions[row_cursor].height = 17
        row_cursor += 1

    header_row = row_cursor + 1
    ws.row_dimensions[row_cursor].height = 6
    ws.row_dimensions[header_row].height = 22
    for col_idx, h in enumerate(headers, start=1):
        c = ws.cell(row=header_row, column=col_idx, value=h)
        c.font = Font(name='Calibri', size=10.5, bold=True, color='FFFFFF')
        c.fill = head_fill
        c.border = border
        c.alignment = Alignment(horizontal='center' if col_idx > 1 else 'left', vertical='center')

    for r_offset, rdata in enumerate(rows):
        r_num = header_row + 1 + r_offset
        is_even = r_offset % 2 == 1
        for col_idx, val in enumerate(rdata, start=1):
            c = ws.cell(row=r_num, column=col_idx, value=val)
            c.font = Font(name='Calibri', size=10, color='0F172A')
            c.border = border
            if is_even:
                c.fill = zebra_fill
            if isinstance(val, (int, float)):
                c.alignment = Alignment(horizontal='right', vertical='center')
                c.number_format = '#,##0.0' if isinstance(val, float) else '#,##0'
            else:
                c.alignment = Alignment(horizontal='left', vertical='center', wrap_text=False)

    # Otomatik sütun genişliği
    for col_idx in range(1, ncols + 1):
        letter = get_column_letter(col_idx)
        max_len = len(str(headers[col_idx - 1]))
        for rdata in rows[:500]:
            if col_idx - 1 < len(rdata):
                max_len = max(max_len, len(str(rdata[col_idx - 1] if rdata[col_idx - 1] is not None else '')))
        ws.column_dimensions[letter].width = min(46, max(12, max_len + 4))

    ws.freeze_panes = f'A{header_row + 1}'
    if rows:
        ws.auto_filter.ref = f'A{header_row}:{last_col}{header_row + len(rows)}'


def build_analytics_xlsx(request, report_type: str = 'ozet') -> bytes:
    from openpyxl import Workbook

    report_type = normalize_report_type(report_type)
    branding = _resolve_branding(request)
    chips = _filter_chips(request)
    now = timezone.localtime(timezone.now()).strftime('%d.%m.%Y %H:%M')
    kurum = branding['kurum_ad']
    sube = branding['sube_ad']
    scope = f'{kurum} · {sube}' if sube else kurum
    meta = [f'{scope}  |  Rapor Tarihi: {now}', f'Kapsam: {" · ".join(chips)}']

    wb = Workbook()
    ws = wb.active
    title = f'3K Kampüs — {REPORT_TITLES[report_type]}'

    if report_type == 'ozet':
        ws.title = 'Özet'
        s = A.summary(request)
        actions = A.action_items(request)
        pr = A.priority_summary(request)
        rate = A.usage_rate(request)
        _write_sheet(
            ws,
            title,
            ['Metrik', 'Değer'],
            [
                ['Toplam Kaynak', s['total_books']],
                ['Kullanılan Kaynak', s['used_books']],
                ['Kullanım Oranı %', float(rate.get('usage_rate_percent') or 0)],
                ['Havuz Ataması (öğrenci-kitap)', s['student_assignments']],
                ['Aktif Yayınevi', s['publisher_count']],
                ['İçeriği Tamam', s['content_complete']],
                ['İçeriği Eksik', s['content_incomplete']],
                ['Yayınevi Eşleşmemiş', s['unmatched_publisher']],
                ['Çok Kullanılan + İçerik Eksik', actions.get('hot_incomplete', 0)],
                ['Atıl (Kullanılmayan)', actions.get('idle_books', 0)],
                ['Öncelik — Kritik', pr.get('kritik', 0)],
                ['Öncelik — Yüksek', pr.get('yuksek', 0)],
                ['Öncelik — Orta', pr.get('orta', 0)],
                ['Öncelik — Düşük', pr.get('dusuk', 0)],
            ],
            meta_lines=meta,
        )
    elif report_type == 'kullanim':
        ws.title = 'Kullanım'
        metric = A._filter_value(request, 'metric') or 'students'
        if metric not in ('students', 'intensity', 'any'):
            metric = 'students'
        rows = A.top_books(request, metric=metric, limit=0, used_only=True)
        _write_sheet(
            ws,
            title,
            ['Kitap', 'Yayınevi', 'Ders', 'Havuzdaki Öğrenci', 'Ödev Kullanımı', 'İçerik'],
            [
                [
                    r['ad'], r['publisher_ad'] or '—', r['ders_ad'],
                    r['student_count'], r['intensity'],
                    'Tamam' if r['icerik_tamamlandi_mi'] else 'Eksik',
                ]
                for r in rows
            ],
            meta_lines=meta,
        )
        ws2 = wb.create_sheet('Trend')
        trend = A.usage_trend(request)
        _write_sheet(
            ws2,
            f'{title} — Trend',
            ['Ay', 'Havuza Ekleme', 'Ödev Kullanımı'],
            [[_fmt_month(r['month']), r['assignments'], r['intensity']] for r in trend],
            meta_lines=meta,
        )
    elif report_type == 'yayinevi':
        ws.title = 'Yayınevleri'
        pubs = A.publishers_report(request)
        _write_sheet(
            ws,
            title,
            ['Yayınevi', 'Kitap', 'Havuzdaki Öğrenci', 'Ödev Kullanımı', 'Pay %'],
            [
                [p['publisher_ad'], p['book_count'], p['student_count'], p['intensity'], float(p['share_percent'])]
                for p in pubs
            ],
            meta_lines=meta,
        )
    elif report_type == 'ders':
        ws.title = 'Dersler'
        lessons = A.by_lesson(request)
        _write_sheet(
            ws,
            title,
            ['Ders', 'Kitap', 'Kullanılan', 'Tamam', 'Eksik', 'İlişki'],
            [
                [r['ders_ad'], r['book_count'], r['used_books'], r['content_complete'], r['content_incomplete'], r['student_assignments']]
                for r in lessons
            ],
            meta_lines=meta,
        )
        ws2 = wb.create_sheet('Öğrenci Başına Ort.')
        avg = A.avg_per_student(request)
        _write_sheet(
            ws2,
            f'{title} — Öğrenci Başına Ortalama',
            ['Ders', 'Öğrenci', 'Ortalama'],
            [[r['ders_ad'], r['student_count'], float(r['avg_resources'])] for r in avg],
            meta_lines=meta,
        )
    elif report_type == 'icerik':
        ws.title = 'İçeriği Eksik'
        inc = A.incomplete_books(request)
        _write_sheet(
            ws,
            title,
            ['Kitap', 'Ders', 'Yayınevi', 'Ünite Sayısı', 'Havuzdaki Öğrenci', 'Öncelik'],
            [
                [r['ad'], r['ders_ad'], r['publisher_ad'] or '—', r.get('unit_count', 0), r['student_count'], r['priority']]
                for r in inc
            ],
            meta_lines=meta,
        )
    elif report_type == 'koc':
        ws.title = 'Koçlar'
        coaches = A.by_coach(request)
        _write_sheet(
            ws,
            title,
            ['Koç', 'Öğrenci', 'Atama', 'Ortalama'],
            [[r['coach_ad'], r['student_count'], r['resource_count'], float(r['avg_resources'])] for r in coaches],
            meta_lines=meta,
        )
    elif report_type == 'ekleyenler':
        ws.title = 'Ekleyenler'
        data = A.by_creator(request)
        _write_sheet(
            ws,
            title,
            ['Kişi', 'Eklenen Kitap', 'Tamam', 'Eksik', 'Eklenen Ünite', 'Son Ekleme'],
            [
                [
                    c['ad_soyad'], c['book_count'], c['complete_count'],
                    c['incomplete_count'], c['unit_count'], c['last_added_at'] or '—',
                ]
                for c in data['creators']
            ],
            meta_lines=meta,
        )
        ws2 = wb.create_sheet('Son Eklenen Kitaplar')
        _write_sheet(
            ws2,
            f'{title} — Son Eklenen Kitaplar',
            ['Kitap', 'Ders', 'Yayınevi', 'Ekleyen', 'Ünite', 'Eklenme Tarihi'],
            [
                [
                    b['ad'], b['ders_ad'], b['publisher_ad'] or '—',
                    b['created_by_ad'], b['unit_count'], b['created_at'] or '—',
                ]
                for b in data['recent_books']
            ],
            meta_lines=meta,
        )
    elif report_type == 'atil':
        ws.title = 'Atıl Kaynaklar'
        days_raw = A._filter_value(request, 'days')
        days = A._safe_int(days_raw) if days_raw not in (None, '', 'null') else None
        idle = A.idle_books(request, days=days)
        _write_sheet(
            ws,
            title,
            ['Kitap', 'Ders', 'Yayınevi'],
            [[r['ad'], r['ders_ad'], r['publisher_ad'] or '—'] for r in idle],
            meta_lines=meta,
        )
    elif report_type == 'degisim':
        ws.title = 'Havuz Büyüme'
        growth = A.pool_growth(request)
        _write_sheet(
            ws,
            title,
            ['Ay', 'Eklenen', 'Kaldırılan', 'Net', 'Büyüme %'],
            [
                [
                    _fmt_month(r['month']), r['added'], r['removed'], r['net'],
                    float(r['growth_percent']) if r['growth_percent'] is not None else '—',
                ]
                for r in growth
            ],
            meta_lines=meta,
        )
        ws2 = wb.create_sheet('Giriş-Çıkış')
        churn_rows = A.churn(request)
        _write_sheet(
            ws2,
            f'{title} — Havuza Giriş-Çıkış',
            ['Kitap', 'Eklenme', 'Kaldırılma', 'Net'],
            [[r['ad'], r['added'], r['removed'], r['net']] for r in churn_rows],
            meta_lines=meta,
        )

    buf = BytesIO()
    wb.save(buf)
    return buf.getvalue()
