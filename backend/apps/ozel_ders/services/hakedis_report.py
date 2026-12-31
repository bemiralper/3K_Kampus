from collections import defaultdict
from datetime import datetime
from decimal import Decimal
from io import BytesIO
from xml.sax.saxutils import escape

from django.http import HttpResponse

UNIT_NAMES = {'SAAT_BASI': 'Ders başı', 'DERS_BASI': 'Ders başı'}
HEADERS = ('Tarih', 'Saat', 'Öğretmen', 'Öğrenci', 'Ders', 'Dakika', 'Ücret tipi',
           'Birim (₺)', 'Tutar (₺)', 'Durum', 'Bordro', 'Açıklama')


def _fmt_tl(val: Decimal) -> str:
    return f'{val:,.2f} ₺'.replace(',', 'X').replace('.', ',').replace('X', '.')


def build_report(rows, yil, ay, kind, *, kurum_ad: str = '3K Kampüs', sube_ad: str = ''):
    records = [
        (
            row['tarih'], row['start_time'], row['ogretmen_ad'], row['ogrenci_ad'], row['ders_ad'],
            row['sure_dk'], UNIT_NAMES.get((row.get('hesap_detayi') or {}).get('ucret_tipi'), '—'),
            Decimal(str(row['birim_ucret'])), Decimal(str(row['tutar'])), row['durum_display'],
            row['aylik_hakedis'], row['aciklama'],
        ) for row in rows
    ]
    total = sum((record[8] for record, row in zip(records, rows) if row['durum'] != 'IPTAL'), Decimal('0'))
    teachers = defaultdict(lambda: [0, 0, 0, 0, 0, 0, Decimal('0')])
    # [count, sure_dk, inceleme, taslak, onayli, bordro, tutar]
    for record, row in zip(records, rows):
        st = teachers[(row['ogretmen'], record[2])]
        st[0] += 1
        st[1] += int(row.get('sure_dk') or 0)
        d = row['durum']
        if d == 'INCELEME':
            st[2] += 1
        elif d == 'TASLAK':
            st[3] += 1
        elif d == 'ONAYLANDI':
            st[4] += 1
        elif d == 'BORDOYA_ISLENDI':
            st[5] += 1
        if d != 'IPTAL':
            st[6] += record[8]
    title = f'Özel ders hakedişleri · {ay:02d}/{yil}'
    buf = BytesIO()
    if kind == 'xlsx':
        from openpyxl import Workbook
        from openpyxl.styles import Alignment, Font, PatternFill
        from openpyxl.utils import get_column_letter

        workbook = Workbook()
        sheet = workbook.active
        sheet.title = 'Hakedişler'
        sheet.append([title])
        sheet.append(HEADERS)
        for record in records:
            sheet.append(record)
            for cell in sheet[sheet.max_row]:
                if isinstance(cell.value, str):
                    cell.data_type = 's'
            for column in (8, 9):
                sheet.cell(sheet.max_row, column).number_format = '#,##0.00'
            sheet.cell(sheet.max_row, 12).alignment = Alignment(wrap_text=True)
        sheet.auto_filter.ref = f'A2:L{sheet.max_row}'
        sheet.append(['İptal hariç toplam', *([None] * 7), total])
        sheet.cell(sheet.max_row, 9).number_format = '#,##0.00'
        sheet.freeze_panes = 'A3'
        sheet.print_title_rows = '1:2'
        sheet.page_setup.paperSize = sheet.PAPERSIZE_A4
        sheet.page_setup.orientation = sheet.ORIENTATION_LANDSCAPE
        sheet.sheet_properties.pageSetUpPr.fitToPage = True
        sheet.page_setup.fitToWidth = 1
        sheet.page_setup.fitToHeight = 0
        for col, width in enumerate((15, 9, 22, 22, 22, 9, 14, 13, 13, 22, 10, 34), 1):
            sheet.column_dimensions[get_column_letter(col)].width = width
        for cell in sheet[2]:
            cell.fill = PatternFill('solid', fgColor='005EA2')
            cell.font = Font(color='FFFFFF', bold=True)
        summary = workbook.create_sheet('Öğretmen özeti')
        summary.append(['Öğretmen', 'Kayıt', 'Tutar (₺)'])
        for (_, name), st in sorted(teachers.items(), key=lambda item: item[0][1]):
            summary.append([name, st[0], st[6]])
            summary.cell(summary.max_row, 1).data_type = 's'
            summary.cell(summary.max_row, 3).number_format = '#,##0.00'
        summary.column_dimensions['A'].width = 36
        summary.column_dimensions['C'].width = 17
        summary.freeze_panes = 'A2'
        summary.page_setup.paperSize = summary.PAPERSIZE_A4
        workbook.save(buf)
        content_type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    else:
        from reportlab.lib import colors
        from reportlab.lib.pagesizes import A4, landscape
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.lib.units import mm
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
        from apps.ozel_ders.services.pdf_brand import (
            BRAND,
            LINE,
            SIDE,
            brand_header,
            draw_page_chrome,
            header_styles,
            register_fonts,
        )

        page_w, page_h = landscape(A4)
        content_w = page_w - 2 * SIDE
        font, bold = register_fonts()
        h_styles = header_styles(font, bold)
        style = ParagraphStyle('Hakediş', fontName=font, fontSize=7.4, leading=9.8, textColor=colors.HexColor('#0F172A'))
        style_b = ParagraphStyle('HakedişB', parent=style, fontName=bold)
        style_r = ParagraphStyle('HakedişR', parent=style, alignment=2)
        style_rb = ParagraphStyle('HakedişRB', parent=style_b, alignment=2)
        sec_title = ParagraphStyle('SecT', fontName=bold, fontSize=9.5, leading=13, textColor=colors.HexColor('#005EA2'))
        header = ParagraphStyle('Sütun', parent=style, fontName=bold, fontSize=7.2, textColor=colors.white)
        header_r = ParagraphStyle('SütunR', parent=header, alignment=2)
        kpi_lbl = ParagraphStyle('KpiL', fontName=font, fontSize=6.8, leading=9, textColor=colors.HexColor('#64748B'))
        kpi_val = ParagraphStyle('KpiV', fontName=bold, fontSize=11, leading=14, textColor=colors.HexColor('#0F172A'))

        meta_parts = [kurum_ad or '3K Kampüs']
        if sube_ad:
            meta_parts.append(sube_ad)
        meta_parts.append(f'Oluşturma: {datetime.now().strftime("%d.%m.%Y %H:%M")}')

        count_inceleme = sum(1 for r in rows if r['durum'] == 'INCELEME')
        count_taslak = sum(1 for r in rows if r['durum'] == 'TASLAK')
        count_onayli = sum(1 for r in rows if r['durum'] == 'ONAYLANDI')
        count_bordro = sum(1 for r in rows if r['durum'] == 'BORDOYA_ISLENDI')

        kpi_table = Table(
            [[
                [Paragraph('TOPLAM KAYIT', kpi_lbl), Paragraph(f'{len(rows)} kayıt', kpi_val)],
                [Paragraph('İPTAL HARİÇ TOPLAM', kpi_lbl), Paragraph(_fmt_tl(total), kpi_val)],
                [Paragraph('İNCELEME / TASLAK', kpi_lbl), Paragraph(f'{count_inceleme} / {count_taslak}', kpi_val)],
                [Paragraph('ONAYLI / BORDRODA', kpi_lbl), Paragraph(f'{count_onayli} / {count_bordro}', kpi_val)],
            ]],
            colWidths=[content_w / 4] * 4,
        )
        kpi_table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), colors.HexColor('#F8FAFC')),
            ('BOX', (0, 0), (-1, -1), 0.5, colors.HexColor(LINE)),
            ('INNERGRID', (0, 0), (-1, -1), 0.5, colors.HexColor(LINE)),
            ('LEFTPADDING', (0, 0), (-1, -1), 8),
            ('RIGHTPADDING', (0, 0), (-1, -1), 8),
            ('TOPPADDING', (0, 0), (-1, -1), 6),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 6),
        ]))

        story = brand_header(
            h_styles,
            kicker='Özel Dersler · Hakediş & Bordro',
            title=title,
            meta=' · '.join(meta_parts),
            content_w=content_w,
        )
        story.extend([Spacer(1, 8), kpi_table, Spacer(1, 10)])

        # Öğretmen özeti tablosu
        if teachers:
            story.append(Paragraph('Öğretmen Özeti', sec_title))
            story.append(Spacer(1, 4))
            t_rows = [[
                Paragraph('Öğretmen', header),
                Paragraph('Kayıt', header_r),
                Paragraph('Süre (sa)', header_r),
                Paragraph('İnceleme', header_r),
                Paragraph('Taslak', header_r),
                Paragraph('Onaylı', header_r),
                Paragraph('Bordroda', header_r),
                Paragraph('Toplam Tutar', header_r),
            ]]
            for (_, name), st in sorted(teachers.items(), key=lambda item: (-item[1][6], item[0][1])):
                t_rows.append([
                    Paragraph(escape(name), style_b),
                    Paragraph(str(st[0]), style_r),
                    Paragraph(f'{st[1] / 60:.1f}', style_r),
                    Paragraph(str(st[2]), style_r),
                    Paragraph(str(st[3]), style_r),
                    Paragraph(str(st[4]), style_r),
                    Paragraph(str(st[5]), style_r),
                    Paragraph(escape(_fmt_tl(st[6])), style_rb),
                ])
            t_widths = [content_w * 0.30, content_w * 0.08, content_w * 0.09, content_w * 0.09,
                        content_w * 0.09, content_w * 0.09, content_w * 0.10, content_w * 0.16]
            t_table = Table(t_rows, colWidths=t_widths, repeatRows=1)
            t_table.setStyle(TableStyle([
                ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor(BRAND)),
                ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F4F8FC')]),
                ('LINEBELOW', (0, 1), (-1, -1), 0.3, colors.HexColor(LINE)),
                ('VALIGN', (0, 0), (-1, -1), 'MIDDLE'),
                ('TOPPADDING', (0, 0), (-1, -1), 4),
                ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
                ('LEFTPADDING', (0, 0), (-1, -1), 5),
                ('RIGHTPADDING', (0, 0), (-1, -1), 5),
            ]))
            story.extend([t_table, Spacer(1, 12)])

        # Detay oturum listesi
        story.append(Paragraph('Detay Hakediş Kayıtları', sec_title))
        story.append(Spacer(1, 4))
        d_rows = [[
            Paragraph(escape(label), header_r if idx in (5, 7, 8) else header)
            for idx, label in enumerate(HEADERS)
        ]]
        for record in records:
            cells = []
            for idx, value in enumerate(record):
                txt = f'{value:.2f}' if isinstance(value, Decimal) else str(value or '—')
                cells.append(Paragraph(escape(txt), style_r if idx in (5, 7, 8) else style))
            d_rows.append(cells)

        ratio = [60, 34, 92, 86, 74, 34, 52, 52, 56, 66, 36, content_w - 642]
        if ratio[-1] < 80:
            scale = content_w / sum(ratio)
            col_widths = [w * scale for w in ratio]
        else:
            col_widths = ratio
        table = Table(d_rows, colWidths=col_widths, repeatRows=1)
        table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor(BRAND)),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#F4F8FC')]),
            ('LINEBELOW', (0, 1), (-1, -1), 0.25, colors.HexColor(LINE)),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
            ('TOPPADDING', (0, 0), (-1, -1), 3.5),
            ('BOTTOMPADDING', (0, 0), (-1, -1), 3.5),
            ('LEFTPADDING', (0, 0), (-1, -1), 4),
            ('RIGHTPADDING', (0, 0), (-1, -1), 4),
        ]))
        story.append(table)

        caption = f'{" · ".join(meta_parts[:2])} · Özel Ders Hakediş Raporu ({ay:02d}/{yil})'
        doc = SimpleDocTemplate(
            buf,
            pagesize=landscape(A4),
            leftMargin=SIDE,
            rightMargin=SIDE,
            topMargin=14 * mm,
            bottomMargin=16 * mm,
        )
        doc.build(
            story,
            onFirstPage=lambda c, d: draw_page_chrome(c, d, font, caption, page_w=page_w, page_h=page_h),
            onLaterPages=lambda c, d: draw_page_chrome(
                c, d, font, caption, running_title=title, font_bold=bold, page_w=page_w, page_h=page_h,
            ),
        )
        content_type = 'application/pdf'
    response = HttpResponse(buf.getvalue(), content_type=content_type)
    response['Content-Disposition'] = f'attachment; filename="ozel-ders-hakedis-{yil}-{ay:02d}.{kind}"'
    response['Cache-Control'] = 'private, no-store'
    return response
