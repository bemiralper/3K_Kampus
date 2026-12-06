from collections import defaultdict
from decimal import Decimal
from io import BytesIO
from xml.sax.saxutils import escape

from django.http import HttpResponse

UNIT_NAMES = {'SAAT_BASI': 'Saat başı', 'DERS_BASI': 'Ders başı'}
HEADERS = ('Tarih', 'Saat', 'Öğretmen', 'Öğrenci', 'Ders', 'Dakika', 'Ücret tipi',
           'Birim (₺)', 'Tutar (₺)', 'Durum', 'Bordro', 'Açıklama')


def build_report(rows, yil, ay, kind):
    records = [
        (
            row['tarih'], row['start_time'], row['ogretmen_ad'], row['ogrenci_ad'], row['ders_ad'],
            row['sure_dk'], UNIT_NAMES.get(row['hesap_detayi'].get('ucret_tipi'), '—'),
            Decimal(str(row['birim_ucret'])), Decimal(str(row['tutar'])), row['durum_display'],
            row['aylik_hakedis'], row['aciklama'],
        ) for row in rows
    ]
    total = sum((record[8] for record, row in zip(records, rows) if row['durum'] != 'IPTAL'), Decimal('0'))
    teachers = defaultdict(lambda: [0, Decimal('0')])
    for record, row in zip(records, rows):
        if row['durum'] != 'IPTAL':
            subtotal = teachers[(row['ogretmen'], record[2])]
            subtotal[0] += 1
            subtotal[1] += record[8]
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
            cell.fill = PatternFill('solid', fgColor='174567')
            cell.font = Font(color='FFFFFF', bold=True)
        summary = workbook.create_sheet('Öğretmen özeti')
        summary.append(['Öğretmen', 'Kayıt', 'Tutar (₺)'])
        for (_, name), (count, amount) in sorted(teachers.items(), key=lambda item: item[0][1]):
            summary.append([name, count, amount])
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
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
        from apps.ozel_ders.services.haftalik_program_pdf import _register_fonts

        font, bold = _register_fonts()
        style = ParagraphStyle('Hakediş', fontName=font, fontSize=8, leading=11)
        heading = ParagraphStyle('Başlık', parent=style, fontName=bold, fontSize=16, leading=20)
        header = ParagraphStyle('Sütun', parent=style, fontName=bold, textColor=colors.white)
        data = [[Paragraph(escape(label), header) for label in HEADERS]]
        for record in records:
            data.append([
                Paragraph(escape(f'{value:.2f}' if isinstance(value, Decimal) else str(value or '—')), style)
                for value in record
            ])
        table = Table(data, colWidths=[64, 39, 90, 90, 78, 36, 57, 53, 56, 65, 39, 101], repeatRows=1)
        table.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#174567')),
            ('ROWBACKGROUNDS', (0, 1), (-1, -1), [colors.white, colors.HexColor('#eff5fa')]),
            ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ]))
        doc = SimpleDocTemplate(buf, pagesize=landscape(A4), leftMargin=27, rightMargin=27)
        doc.build([Paragraph(escape(title), heading), Spacer(1, 8),
                   Paragraph(f'{len(rows)} kayıt · İptal hariç toplam {total:.2f} ₺', style), Spacer(1, 10), table])
        content_type = 'application/pdf'
    response = HttpResponse(buf.getvalue(), content_type=content_type)
    response['Content-Disposition'] = f'attachment; filename="ozel-ders-hakedis-{yil}-{ay:02d}.{kind}"'
    response['Cache-Control'] = 'private, no-store'
    return response
