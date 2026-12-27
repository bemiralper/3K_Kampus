"""Kaynak Analizleri — Kurumsal, Logolu, Modern A4 PDF Rapor Motoru (Playwright/Chromium)."""
from __future__ import annotations

import html
from typing import Any

from django.utils import timezone

from apps.communication.application.html_to_pdf import render_html_to_pdf
from apps.resources.application import analytics as A
from apps.resources.scoping import get_request_kurum_id, get_request_sube_id


BRAND_NAVY = '#0b2545'
BRAND_PRIMARY = '#0262a7'
BRAND_BLUE = '#0377c8'
BRAND_SKY = '#38bdf8'

REPORT_TITLES = {
    'ozet': 'Özet Raporu',
    'kullanim': 'Kullanım Raporu',
    'yayinevi': 'Yayınevi Raporu',
    'ders': 'Ders Raporu',
    'icerik': 'İçerik Raporu',
    'koc': 'Koç Raporu',
    'ekleyenler': 'Ekleyenler Raporu',
    'atil': 'Atıl Kaynaklar Raporu',
    'degisim': 'Değişim Raporu',
}

REPORT_SUBTITLES = {
    'ozet': 'Kurum kaynak envanteri, kullanım oranı ve öncelikli aksiyon özeti',
    'kullanim': 'Öğrenci havuzu ve ödev / çalışma programı kullanım sıralaması',
    'yayinevi': 'Yayınevi bazında kaynak dağılımı, kullanım ve pazar payı',
    'ders': 'Ders bazlı envanter, içerik yeterliliği ve yayınevi matrisi',
    'icerik': 'İçeriği eksik kaynaklar ve müdahale öncelik sıralaması',
    'koc': 'Koç bazında öğrenci başına düşen kaynak havuzu dağılımı',
    'ekleyenler': 'Kaynak kitap ve ünite ekleyen ekip üyeleri ile ekleme tarihleri',
    'atil': 'Kullanılmayan veya uzun süredir atama yapılmamış kaynaklar',
    'degisim': 'Aylık havuz büyüme trendi ve kitap giriş-çıkış hareketleri',
}

REPORT_ALIASES = {
    'genel': 'ozet',
    'top': 'kullanim',
    'kullanilan': 'kullanim',
    'eksik': 'icerik',
    'mudahale': 'icerik',
    'tamamlanma': 'ders',
}

MONTHS_TR = [
    'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
]


def normalize_report_type(report_type: str | None) -> str:
    key = (report_type or 'ozet').strip().lower()
    key = REPORT_ALIASES.get(key, key)
    return key if key in REPORT_TITLES else 'ozet'


def _esc(val: Any) -> str:
    return html.escape(str(val if val is not None else ''))


def _fmt_int(val: Any) -> str:
    try:
        n = int(val or 0)
    except (TypeError, ValueError):
        return _esc(val)
    return f'{n:,}'.replace(',', '.')


def _fmt_float(val: Any, digits: int = 1) -> str:
    try:
        n = float(val)
    except (TypeError, ValueError):
        return '—'
    s = f'{n:,.{digits}f}'
    return s.replace(',', '_').replace('.', ',').replace('_', '.')


def _fmt_month_tr(ym: str | None) -> str:
    raw = str(ym or '').strip()
    if len(raw) == 7 and raw[4] == '-':
        try:
            year = raw[:4]
            m_idx = int(raw[5:7]) - 1
            if 0 <= m_idx < 12:
                return f'{MONTHS_TR[m_idx]} {year}'
        except ValueError:
            pass
    return raw or '—'


def _badge(label: str, tone: str = 'muted') -> str:
    return f'<span class="badge is-{tone}">{_esc(label)}</span>'


def _priority_badge(priority: str | None) -> str:
    key = str(priority or '').strip().lower()
    mapping = {
        'kritik': ('Kritik', 'bad'),
        'yuksek': ('Yüksek', 'warn'),
        'orta': ('Orta', 'primary'),
        'dusuk': ('Düşük', 'muted'),
    }
    label, tone = mapping.get(key, (str(priority or '—'), 'muted'))
    return _badge(label, tone)


def _signed_badge(val: int | float) -> str:
    n = int(val or 0)
    if n > 0:
        return _badge(f'+{_fmt_int(n)}', 'good')
    if n < 0:
        return _badge(_fmt_int(n), 'bad')
    return _badge('0', 'muted')


def _growth_badge(val: Any) -> str:
    if val is None:
        return '<span class="muted">—</span>'
    try:
        n = float(val)
    except (TypeError, ValueError):
        return '<span class="muted">—</span>'
    abs_txt = _fmt_float(abs(n), 1)
    if n > 0:
        return _badge(f'+%{abs_txt}', 'good')
    if n < 0:
        return _badge(f'-%{abs_txt}', 'bad')
    return _badge('%0,0', 'muted')


def _bar_cell(value: float, max_value: float, color: str = BRAND_PRIMARY, label: str | None = None) -> str:
    pct = 0.0 if max_value <= 0 else min(100.0, max(0.0, (value / max_value) * 100.0))
    txt = label if label is not None else _fmt_int(value)
    return (
        '<div class="bar-cell">'
        f'<span class="bar-val">{_esc(txt)}</span>'
        f'<span class="bar-track"><span class="bar-fill" style="width:{pct:.1f}%;background:{color};"></span></span>'
        '</div>'
    )


def _kpi_grid(cards: list[tuple[str, str, str, str]]) -> str:
    """cards: [(label, value, hint, tone)]"""
    items = []
    for label, value, hint, tone in cards:
        hint_html = f'<div class="kpi-hint">{_esc(hint)}</div>' if hint else ''
        items.append(
            f'<div class="kpi-card is-{tone}">'
            f'<div class="kpi-label">{_esc(label)}</div>'
            f'<div class="kpi-value">{_esc(value)}</div>'
            f'{hint_html}'
            '</div>'
        )
    cols = min(len(cards), 3) if len(cards) == 6 else min(len(cards), 4)
    return f'<div class="kpi-grid cols-{cols}">{"".join(items)}</div>'


def _data_table(
    headers: list[tuple[str, str]],
    rows: list[list[str]],
    *,
    show_index: bool = True,
    empty_text: str = 'Kayıt bulunamadı.',
) -> str:
    """headers: [(label, align 'left'|'right'|'center')]; cells are pre-escaped HTML."""
    ths = ['<th class="col-idx">#</th>'] if show_index else []
    for label, align in headers:
        ths.append(f'<th class="al-{align}">{_esc(label)}</th>')
    body_rows = []
    for idx, row in enumerate(rows, start=1):
        tds = [f'<td class="col-idx">{idx}</td>'] if show_index else []
        for cell_idx, cell_html in enumerate(row):
            align = headers[cell_idx][1]
            tds.append(f'<td class="al-{align}">{cell_html}</td>')
        body_rows.append(f'<tr>{"".join(tds)}</tr>')
    if not body_rows:
        span = len(headers) + (1 if show_index else 0)
        body_rows.append(f'<tr><td colspan="{span}" class="empty-row">{_esc(empty_text)}</td></tr>')
    return f'<table><thead><tr>{"".join(ths)}</tr></thead><tbody>{"".join(body_rows)}</tbody></table>'


def _request_extra(request, key: str) -> str | None:
    return A._filter_value(request, key)


def _filter_chips(request) -> list[str]:
    f = A._parse_filters(request)
    chips: list[str] = []
    icerik = f.get('icerik')
    if icerik == 'tamam':
        chips.append('İçerik: Tamam')
    elif icerik == 'eksik':
        chips.append('İçerik: Eksik')
    else:
        chips.append('İçerik: Tümü')

    publisher_id = f.get('publisher_id')
    if publisher_id:
        if str(publisher_id).lower() in ('null', 'none', 'empty', '0'):
            chips.append('Yayınevi: Boş')
        else:
            from apps.resources.models import ResourcePublisher
            pid = A._safe_int(publisher_id)
            pub = ResourcePublisher.objects.filter(pk=pid).first() if pid is not None else None
            chips.append(f'Yayınevi: {pub.ad if pub else publisher_id}')

    ders_id = f.get('ders_id')
    if ders_id:
        from apps.egitim_tanimlari.models import Ders
        did = A._safe_int(ders_id)
        ders = Ders.objects.filter(pk=did).first() if did is not None else None
        chips.append(f'Ders: {ders.ad if ders else ders_id}')

    sinif_id = f.get('sinif_id')
    if sinif_id:
        from apps.egitim_tanimlari.models import SinifSeviyesi
        sid = A._safe_int(sinif_id)
        sinif = SinifSeviyesi.objects.filter(pk=sid).first() if sid is not None else None
        chips.append(f'Sınıf: {sinif.ad if sinif else sinif_id}')

    date_from = f.get('date_from')
    date_to = f.get('date_to')
    if date_from or date_to:
        chips.append(f'Tarih: {date_from or "…"} – {date_to or "…"}')

    days = _request_extra(request, 'days')
    if days:
        chips.append(f'Atıl penceresi: son {days} gün')

    metric = _request_extra(request, 'metric')
    if metric == 'intensity':
        chips.append('Sıralama: ödev kullanımı')
    elif metric == 'students':
        chips.append('Sıralama: havuzdaki öğrenci')

    return chips


def _resolve_branding(request) -> dict[str, Any]:
    kurum_id = get_request_kurum_id(request)
    sube_id = get_request_sube_id(request, kurum_id=kurum_id)
    kurum_ad = '3K Kampüs'
    sube_ad = ''
    logo_uri = None

    if kurum_id:
        try:
            from apps.kurum.domain.models import Kurum
            k = Kurum.objects.filter(pk=kurum_id).only('ad').first()
            if k and k.ad:
                kurum_ad = k.ad
        except Exception:
            pass

    if sube_id:
        try:
            from apps.sube.domain.models import Sube
            s = Sube.objects.filter(pk=sube_id).only('ad').first()
            if s and s.ad:
                sube_ad = s.ad
        except Exception:
            pass

    try:
        from apps.finans.application.export.report_html_template import resolve_login_banner_logo
        logo_uri = resolve_login_banner_logo(kurum_id, sube_id)
    except Exception:
        logo_uri = None

    user = getattr(request, 'user', None)
    creator = ''
    if user and getattr(user, 'is_authenticated', False):
        creator = (getattr(user, 'get_full_name', lambda: '')() or getattr(user, 'username', '') or '').strip()

    return {
        'kurum_ad': kurum_ad,
        'sube_ad': sube_ad,
        'logo_uri': logo_uri,
        'creator': creator,
    }


def _sections_ozet(request) -> list[str]:
    s = A.summary(request)
    actions = A.action_items(request)
    priority = A.priority_summary(request)
    rate = A.usage_rate(request)
    total_books = max(1, int(s.get('total_books') or 0))
    complete_pct = round(100 * int(s.get('content_complete') or 0) / total_books, 1) if s.get('total_books') else 0.0
    use_pct = float(rate.get('usage_rate_percent') or 0)

    p_kritik = int(priority.get('kritik') or 0)
    p_yuksek = int(priority.get('yuksek') or 0)
    p_orta = int(priority.get('orta') or 0)
    p_dusuk = int(priority.get('dusuk') or 0)
    p_total = max(1, p_kritik + p_yuksek + p_orta + p_dusuk)

    return [
        _kpi_grid([
            ('Toplam Kaynak', _fmt_int(s['total_books']), 'Aktif katalog', 'primary'),
            ('Kullanılan', _fmt_int(s['used_books']), f'%{ _fmt_float(use_pct, 1) } kullanım oranı', 'sky'),
            ('Havuz Ataması', _fmt_int(s['student_assignments']), 'Öğrenci-kitap ilişkisi', 'indigo'),
            ('Yayınevi', _fmt_int(s['publisher_count']), 'Aktif yayınevi', 'muted'),
            ('İçeriği Tamam', _fmt_int(s['content_complete']), f'%{ _fmt_float(complete_pct, 1) } tamamlandı', 'good'),
            ('İçeriği Eksik', _fmt_int(s['content_incomplete']), 'İçerik girişi bekleyen', 'warn'),
        ]),
        '<div class="two-col">'
        '<div class="panel">'
        '<div class="panel-title">Katalog Sağlık Göstergesi</div>'
        '<div class="gauge-row">'
        f'<div class="gauge-head"><span>Kullanım Oranı</span><strong>%{_fmt_float(use_pct, 1)}</strong></div>'
        f'<div class="gauge-track"><span class="gauge-fill" style="width:{min(100, use_pct):.1f}%;background:{BRAND_PRIMARY};"></span></div>'
        '</div>'
        '<div class="gauge-row">'
        f'<div class="gauge-head"><span>İçerik Tamamlanma</span><strong>%{_fmt_float(complete_pct, 1)}</strong></div>'
        f'<div class="gauge-track"><span class="gauge-fill" style="width:{min(100, complete_pct):.1f}%;background:#10b981;"></span></div>'
        '</div>'
        '</div>'
        '<div class="panel">'
        '<div class="panel-title">Öncelik Dağılımı</div>'
        '<div class="stacked-bar">'
        f'<span style="width:{100*p_kritik/p_total:.1f}%;background:#dc2626;"></span>'
        f'<span style="width:{100*p_yuksek/p_total:.1f}%;background:#f59e0b;"></span>'
        f'<span style="width:{100*p_orta/p_total:.1f}%;background:#0284c7;"></span>'
        f'<span style="width:{100*p_dusuk/p_total:.1f}%;background:#94a3b8;"></span>'
        '</div>'
        '<div class="legend-grid">'
        f'<span><i style="background:#dc2626;"></i>Kritik: <strong>{_fmt_int(p_kritik)}</strong></span>'
        f'<span><i style="background:#f59e0b;"></i>Yüksek: <strong>{_fmt_int(p_yuksek)}</strong></span>'
        f'<span><i style="background:#0284c7;"></i>Orta: <strong>{_fmt_int(p_orta)}</strong></span>'
        f'<span><i style="background:#94a3b8;"></i>Düşük: <strong>{_fmt_int(p_dusuk)}</strong></span>'
        '</div>'
        '</div>'
        '</div>',
        '<section class="sec"><h2>Genel Durum</h2>'
        + _data_table(
            [('Metrik', 'left'), ('Değer', 'right')],
            [
                [_esc('Toplam Kaynak'), _fmt_int(s['total_books'])],
                [_esc('Kullanılan'), _fmt_int(s['used_books'])],
                [_esc('Havuz ataması (öğrenci-kitap)'), _fmt_int(s['student_assignments'])],
                [_esc('Yayınevi'), _fmt_int(s['publisher_count'])],
                [_esc('İçeriği Tamam'), _badge(_fmt_int(s['content_complete']), 'good')],
                [_esc('İçeriği Eksik'), _badge(_fmt_int(s['content_incomplete']), 'warn')],
                [_esc('Yayınevi eşleşmemiş'), _badge(_fmt_int(s['unmatched_publisher']), 'primary')],
            ],
            show_index=False,
        )
        + '</section>',
        '<section class="sec"><h2>Aksiyon Gerekenler</h2>'
        + _data_table(
            [('Aksiyon Kalemi', 'left'), ('Adet', 'right'), ('Durum', 'center')],
            [
                [_esc('Çok kullanılan + içerik eksik'), _fmt_int(actions.get('hot_incomplete', 0)), _badge('Acil', 'bad') if actions.get('hot_incomplete') else _badge('Temiz', 'good')],
                [_esc('İçerik tamamlanmamış'), _fmt_int(actions.get('content_incomplete', 0)), _badge('İncele', 'warn') if actions.get('content_incomplete') else _badge('Temiz', 'good')],
                [_esc('Kullanılmayan'), _fmt_int(actions.get('idle_books', 0)), _badge('Atıl', 'muted') if actions.get('idle_books') else _badge('Temiz', 'good')],
                [_esc('Yayınevi eşleşmemiş'), _fmt_int(actions.get('unmatched_publisher', 0)), _badge('Eşleştir', 'primary') if actions.get('unmatched_publisher') else _badge('Temiz', 'good')],
            ],
            show_index=False,
        )
        + '</section>',
    ]


def _usage_rows(request) -> list[dict]:
    metric = _request_extra(request, 'metric') or 'students'
    if metric not in ('students', 'intensity', 'any'):
        metric = 'students'
    return A.top_books(request, metric=metric, limit=0, used_only=True)


def _sections_kullanim(request) -> list[str]:
    rows = _usage_rows(request)
    trend = A.usage_trend(request)
    total_students = sum(int(r.get('student_count') or 0) for r in rows)
    total_intensity = sum(int(r.get('intensity') or 0) for r in rows)
    complete_cnt = sum(1 for r in rows if r.get('icerik_tamamlandi_mi'))
    max_students = max([int(r.get('student_count') or 0) for r in rows] or [1])
    max_intensity = max([int(r.get('intensity') or 0) for r in rows] or [1])
    return [
        _kpi_grid([
            ('Kullanılan Kitap', _fmt_int(len(rows)), 'Aktif filtre kapsamı', 'primary'),
            ('Toplam Havuz Ataması', _fmt_int(total_students), 'Kitap bazlı öğrenci toplamı', 'sky'),
            ('Ödev Kullanımı', _fmt_int(total_intensity), 'Ödev / program seçimi', 'indigo'),
            ('İçeriği Tamam', _fmt_int(complete_cnt), f'{_fmt_int(len(rows) - complete_cnt)} eksik', 'good'),
        ]),
        '<section class="sec"><h2>Kullanılan Kitaplar</h2>'
        f'<p class="note">{_fmt_int(len(rows))} kullanılan kitap (seçili içerik filtresi uygulanmıştır).</p>'
        + _data_table(
            [
                ('Kitap', 'left'),
                ('Yayınevi', 'left'),
                ('Ders', 'left'),
                ('Havuzdaki öğrenci', 'right'),
                ('Ödev kullanımı', 'right'),
                ('İçerik', 'center'),
            ],
            [
                [
                    f'<strong>{_esc(r["ad"])}</strong>',
                    _esc(r['publisher_ad'] or '—'),
                    _esc(r['ders_ad']),
                    _bar_cell(r['student_count'], max_students, BRAND_PRIMARY),
                    _bar_cell(r['intensity'], max_intensity, '#0ea5e9'),
                    _badge('Tamam', 'good') if r['icerik_tamamlandi_mi'] else _badge('Eksik', 'warn'),
                ]
                for r in rows
            ],
        )
        + '</section>',
        '<section class="sec"><h2>Trend</h2>'
        + _data_table(
            [('Ay', 'left'), ('Havuza ekleme', 'right'), ('Ödev kullanımı', 'right')],
            [
                [_esc(_fmt_month_tr(r['month'])), _fmt_int(r['assignments']), _fmt_int(r['intensity'])]
                for r in trend
            ],
            show_index=False,
        )
        + '</section>',
    ]


def _sections_yayinevi(request) -> list[str]:
    pubs = A.publishers_report(request)
    total_books = sum(int(p.get('book_count') or 0) for p in pubs)
    total_students = sum(int(p.get('student_count') or 0) for p in pubs)
    top_share = f'%{_fmt_float(pubs[0]["share_percent"], 1)}' if pubs else '%0,0'
    top_name = pubs[0]['publisher_ad'] if pubs else '—'
    return [
        _kpi_grid([
            ('Yayınevi Sayısı', _fmt_int(len(pubs)), 'Aktif katalogda yer alan', 'primary'),
            ('Toplam Kitap', _fmt_int(total_books), 'Tüm yayınevleri', 'sky'),
            ('Havuz Ataması', _fmt_int(total_students), 'Toplam öğrenci-kitap', 'indigo'),
            ('En Yüksek Pay', top_share, top_name, 'good'),
        ]),
        '<section class="sec"><h2>Yayınevi Kullanımı</h2>'
        + _data_table(
            [
                ('Yayınevi', 'left'),
                ('Kitap', 'right'),
                ('Havuzdaki öğrenci', 'right'),
                ('Ödev kullanımı', 'right'),
                ('Pay %', 'right'),
            ],
            [
                [
                    f'<strong>{_esc(p["publisher_ad"])}</strong>',
                    _fmt_int(p['book_count']),
                    _fmt_int(p['student_count']),
                    _fmt_int(p['intensity']),
                    _bar_cell(p['share_percent'], 100.0, BRAND_PRIMARY, f'%{_fmt_float(p["share_percent"], 1)}'),
                ]
                for p in pubs
            ],
        )
        + '</section>',
    ]


def _sections_ders(request) -> list[str]:
    lessons = A.by_lesson(request)
    avg = A.avg_per_student(request)
    matrix = A.lesson_publisher_matrix(request)
    total_books = sum(int(r.get('book_count') or 0) for r in lessons)
    total_used = sum(int(r.get('used_books') or 0) for r in lessons)
    total_complete = sum(int(r.get('content_complete') or 0) for r in lessons)
    sections = [
        _kpi_grid([
            ('Ders Sayısı', _fmt_int(len(lessons)), 'Aktif katalogda', 'primary'),
            ('Toplam Kitap', _fmt_int(total_books), f'{_fmt_int(total_used)} kullanılan', 'sky'),
            ('İçeriği Tamam', _fmt_int(total_complete), f'{_fmt_int(total_books - total_complete)} eksik', 'good'),
        ]),
        '<section class="sec"><h2>Ders Bazlı Analiz</h2>'
        + _data_table(
            [
                ('Ders', 'left'),
                ('Kitap', 'right'),
                ('Kullanılan', 'right'),
                ('Tamam', 'right'),
                ('Eksik', 'right'),
                ('İlişki', 'right'),
            ],
            [
                [
                    f'<strong>{_esc(r["ders_ad"])}</strong>',
                    _fmt_int(r['book_count']),
                    _fmt_int(r['used_books']),
                    _badge(_fmt_int(r['content_complete']), 'good'),
                    _badge(_fmt_int(r['content_incomplete']), 'warn') if r['content_incomplete'] else _fmt_int(0),
                    _fmt_int(r['student_assignments']),
                ]
                for r in lessons
            ],
        )
        + '</section>',
        '<section class="sec"><h2>Öğrenci Başına Ortalama</h2>'
        + _data_table(
            [('Ders', 'left'), ('Öğrenci', 'right'), ('Ortalama', 'right')],
            [
                [_esc(r['ders_ad']), _fmt_int(r['student_count']), _fmt_float(r['avg_resources'], 2)]
                for r in avg
            ],
        )
        + '</section>',
    ]
    publishers = (matrix or {}).get('publishers') or []
    if publishers and len(publishers) <= 14:
        headers = [('Ders', 'left')] + [(p['ad'], 'right') for p in publishers]
        matrix_rows = []
        for row in (matrix or {}).get('rows') or []:
            cells = [f'<strong>{_esc(row["ders_ad"])}</strong>']
            for p in publishers:
                val = int(row.get('values', {}).get(str(p['id'] or 0), 0) or 0)
                cells.append(f'<strong>{_fmt_int(val)}</strong>' if val > 0 else '<span class="muted">0</span>')
            matrix_rows.append(cells)
        sections.append(
            '<section class="sec"><h2>Ders × Yayınevi</h2>'
            + _data_table(headers, matrix_rows, show_index=False)
            + '</section>'
        )
    elif publishers:
        sections.append(
            f'<p class="note">Ders × Yayınevi matrisi {_fmt_int(len(publishers))} yayınevi '
            'içerdiği için PDF’e eklenmedi. Ekrandan inceleyin.</p>'
        )
    return sections


def _sections_icerik(request) -> list[str]:
    incomplete = A.incomplete_books(request)
    inter = A.intervention(request)
    hot = A.hot_incomplete(request)
    return [
        _kpi_grid([
            ('İçeriği Eksik', _fmt_int(len(incomplete)), 'Tüm eksik kaynaklar', 'warn'),
            ('Müdahale Gereken', _fmt_int(len(inter)), 'Aktif öğrencisi olan', 'primary'),
            ('Çok Kullanılan + Eksik', _fmt_int(len(hot)), 'En yüksek öncelik', 'bad'),
        ]),
        '<section class="sec"><h2>İçeriği Eksik</h2>'
        + _data_table(
            [('Kitap', 'left'), ('Ders', 'left'), ('Yayınevi', 'left'), ('Havuzdaki öğrenci', 'right'), ('Öncelik', 'center')],
            [
                [
                    f'<strong>{_esc(r["ad"])}</strong>',
                    _esc(r['ders_ad']),
                    _esc(r['publisher_ad'] or '—'),
                    _fmt_int(r['student_count']),
                    _priority_badge(r['priority']),
                ]
                for r in incomplete
            ],
        )
        + '</section>',
        '<section class="sec"><h2>Müdahale Gereken</h2>'
        + _data_table(
            [('Öncelik', 'center'), ('Kitap', 'left'), ('Havuzdaki öğrenci', 'right')],
            [
                [_priority_badge(r['priority']), f'<strong>{_esc(r["ad"])}</strong>', _fmt_int(r['student_count'])]
                for r in inter
            ],
        )
        + '</section>',
        '<section class="sec"><h2>Çok kullanılan + eksik</h2>'
        + _data_table(
            [('Kitap', 'left'), ('Havuzdaki öğrenci', 'right'), ('Ödev kullanımı', 'right'), ('Yayınevi', 'left')],
            [
                [f'<strong>{_esc(r["ad"])}</strong>', _fmt_int(r['student_count']), _fmt_int(r['intensity']), _esc(r['publisher_ad'] or '—')]
                for r in hot
            ],
        )
        + '</section>',
    ]


def _sections_koc(request) -> list[str]:
    rows = A.by_coach(request)
    total_students = sum(int(r.get('student_count') or 0) for r in rows)
    total_res = sum(int(r.get('resource_count') or 0) for r in rows)
    max_avg = max([float(r.get('avg_resources') or 0) for r in rows] or [1.0])
    overall_avg = round(total_res / total_students, 2) if total_students else 0.0
    return [
        _kpi_grid([
            ('Koç Sayısı', _fmt_int(len(rows)), 'Aktif kaynak atayan', 'primary'),
            ('Toplam Öğrenci', _fmt_int(total_students), 'Koç atamalı öğrenci', 'sky'),
            ('Havuz Ataması', _fmt_int(total_res), 'Toplam aktif kaynak', 'indigo'),
            ('Genel Ortalama', _fmt_float(overall_avg, 2), 'Öğrenci başı kaynak', 'good'),
        ]),
        '<section class="sec"><h2>Koç Bazlı Kullanım</h2>'
        '<p class="note">Ortalama = koçun öğrencilerine düşen ortalama kaynak havuzu ataması.</p>'
        + _data_table(
            [('Koç', 'left'), ('Öğrenci sayısı', 'right'), ('Havuz ataması', 'right'), ('Öğrenci başı kaynak', 'right')],
            [
                [
                    f'<strong>{_esc(r["coach_ad"])}</strong>',
                    _fmt_int(r['student_count']),
                    _fmt_int(r['resource_count']),
                    _bar_cell(r['avg_resources'], max_avg, BRAND_PRIMARY, _fmt_float(r['avg_resources'], 2)),
                ]
                for r in rows
            ],
        )
        + '</section>',
    ]


def _fmt_dt_tr(iso_val: str | None) -> str:
    if not iso_val:
        return '—'
    from datetime import datetime
    try:
        dt = datetime.fromisoformat(str(iso_val).replace('Z', '+00:00'))
        return timezone.localtime(dt).strftime('%d.%m.%Y %H:%M')
    except Exception:
        return str(iso_val)


def _sections_ekleyenler(request) -> list[str]:
    data = A.by_creator(request)
    sm = data['summary']
    creators = data['creators']
    recent = data['recent_books']
    max_books = max([int(c['book_count'] or 0) for c in creators if not c['is_unknown']] or [1])
    return [
        _kpi_grid([
            ('Ekleyen Kişi', _fmt_int(sm['creator_count']), 'Kayıtlı kullanıcı', 'primary'),
            ('İzlenen Kitap', _fmt_int(sm['tracked_books']), f'{_fmt_int(sm["legacy_unknown_books"])} eski kayıt', 'sky'),
            ('İzlenen Ünite', _fmt_int(sm['tracked_units']), f'Toplam {_fmt_int(sm["total_units"])} ünite', 'good'),
        ]),
        '<section class="sec"><h2>Kişi Bazlı Eklenen Kaynaklar</h2>'
        '<p class="note">Bu özellik devreye alınmadan önce eklenen kayıtlar “Bilinmiyor (eski kayıt)” olarak gösterilir.</p>'
        + _data_table(
            [('Kişi', 'left'), ('Kitap', 'right'), ('Tamam', 'right'), ('Eksik', 'right'), ('Ünite', 'right'), ('Son Ekleme', 'left')],
            [
                [
                    f'<strong>{_esc(c["ad_soyad"])}</strong>',
                    _bar_cell(c['book_count'], max_books, BRAND_PRIMARY),
                    _badge(_fmt_int(c['complete_count']), 'good') if c['complete_count'] else _fmt_int(0),
                    _badge(_fmt_int(c['incomplete_count']), 'warn') if c['incomplete_count'] else _fmt_int(0),
                    _fmt_int(c['unit_count']),
                    _esc(_fmt_dt_tr(c['last_added_at'])),
                ]
                for c in creators
            ],
        )
        + '</section>',
        '<section class="sec"><h2>Son Eklenen Kitaplar</h2>'
        + _data_table(
            [('Kitap', 'left'), ('Ders', 'left'), ('Ekleyen', 'left'), ('Ünite', 'right'), ('Tarih', 'left')],
            [
                [
                    f'<strong>{_esc(b["ad"])}</strong>',
                    _esc(b['ders_ad']),
                    _esc(b['created_by_ad']),
                    _fmt_int(b['unit_count']),
                    _esc(_fmt_dt_tr(b['created_at'])),
                ]
                for b in recent
            ],
        )
        + '</section>',
    ]


def _sections_atil(request) -> list[str]:
    days_raw = _request_extra(request, 'days')
    days = A._safe_int(days_raw) if days_raw not in (None, '', 'null') else None
    rows = A.idle_books(request, days=days)
    window = f'Son {days} günde atama yok' if days else 'Hiç kullanılmayan'
    return [
        _kpi_grid([
            ('Atıl Kaynak', _fmt_int(len(rows)), window, 'warn'),
        ]),
        '<section class="sec"><h2>Atıl Kaynaklar</h2>'
        f'<p class="note">{_esc(window)} · {_fmt_int(len(rows))} kitap arşiv adayı.</p>'
        + _data_table(
            [('Kitap', 'left'), ('Ders', 'left'), ('Yayınevi', 'left')],
            [[f'<strong>{_esc(r["ad"])}</strong>', _esc(r['ders_ad']), _esc(r['publisher_ad'] or '—')] for r in rows],
        )
        + '</section>',
    ]


def _sections_degisim(request) -> list[str]:
    growth = A.pool_growth(request)
    churn_rows = A.churn(request)
    total_add = sum(int(r.get('added') or 0) for r in growth)
    total_rem = sum(int(r.get('removed') or 0) for r in growth)
    total_net = total_add - total_rem
    return [
        _kpi_grid([
            ('Toplam Eklenen', _fmt_int(total_add), f'{len(growth)} aylık pencere', 'good'),
            ('Toplam Kaldırılan', _fmt_int(total_rem), 'Havuzdan çıkarılan', 'warn'),
            ('Net Değişim', f'{"+" if total_net > 0 else ""}{_fmt_int(total_net)}', 'Eklenen − kaldırılan', 'primary'),
        ]),
        '<section class="sec"><h2>Havuz büyüme</h2>'
        + _data_table(
            [('Ay', 'left'), ('Eklenen', 'right'), ('Kaldırılan', 'right'), ('Net', 'right'), ('Büyüme %', 'right')],
            [
                [
                    f'<strong>{_esc(_fmt_month_tr(r["month"]))}</strong>',
                    _fmt_int(r['added']),
                    _fmt_int(r['removed']),
                    _signed_badge(r['net']),
                    _growth_badge(r['growth_percent']),
                ]
                for r in growth
            ],
            show_index=False,
        )
        + '</section>',
        '<section class="sec"><h2>Havuza giriş-çıkış</h2>'
        '<p class="note">Kitabın öğrenci havuzuna kaç kez eklendiği ve kaç kez çıkarıldığı. Net = eklenme − kaldırma.</p>'
        + _data_table(
            [('Kitap', 'left'), ('Eklenme', 'right'), ('Kaldırılma', 'right'), ('Net', 'right')],
            [
                [f'<strong>{_esc(r["ad"])}</strong>', _fmt_int(r['added']), _fmt_int(r['removed']), _signed_badge(r['net'])]
                for r in churn_rows
            ],
        )
        + '</section>',
    ]


SECTION_BUILDERS = {
    'ozet': _sections_ozet,
    'kullanim': _sections_kullanim,
    'yayinevi': _sections_yayinevi,
    'ders': _sections_ders,
    'icerik': _sections_icerik,
    'koc': _sections_koc,
    'ekleyenler': _sections_ekleyenler,
    'atil': _sections_atil,
    'degisim': _sections_degisim,
}


def _footer_template(branding: dict[str, Any], now_str: str) -> str:
    kurum = _esc(branding.get('kurum_ad') or '3K Kampüs')
    creator = _esc(branding.get('creator') or '')
    mid = f'{now_str} · {creator}' if creator else now_str
    return f"""
<div style="width:100%;font-size:7.5px;color:#64748b;padding:0 10mm;
  font-family:'Segoe UI',Arial,sans-serif;display:flex;justify-content:space-between;align-items:center;
  border-top:1px solid #e2e8f0;padding-top:4px;">
  <span style="font-weight:700;color:{BRAND_NAVY};">3K Kampüs <span style="font-weight:400;color:#64748b;">· {kurum}</span></span>
  <span>{mid}</span>
  <span>Sayfa <span class="pageNumber"></span> / <span class="totalPages"></span></span>
</div>
"""


def build_analytics_html(request, report_type: str = 'ozet') -> str:
    report_type = normalize_report_type(report_type)
    title = REPORT_TITLES[report_type]
    subtitle = REPORT_SUBTITLES[report_type]
    now = timezone.localtime(timezone.now()).strftime('%d.%m.%Y %H:%M')
    chips = _filter_chips(request)
    branding = _resolve_branding(request)
    sections = SECTION_BUILDERS[report_type](request)
    body = '\n'.join(sections)

    kurum_ad = branding['kurum_ad']
    sube_ad = branding['sube_ad']
    creator = branding['creator']
    logo_uri = branding['logo_uri']
    scope_line = f'{kurum_ad} · {sube_ad}' if sube_ad else kurum_ad

    if logo_uri:
        logo_html = f'<img src="{logo_uri}" alt="{_esc(kurum_ad)}" class="brand-logo" />'
    else:
        logo_html = f'<div class="brand-monogram">{_esc((kurum_ad or "3K")[:2].upper())}</div>'

    chips_html = ''.join(f'<span class="filter-chip">{_esc(c)}</span>' for c in chips)

    return f"""<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8"/>
<title>{_esc(title)} — {_esc(kurum_ad)}</title>
<style>
  @page {{
    size: A4;
    margin: 10mm 10mm 16mm 10mm;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    font-family: 'Segoe UI', 'Helvetica Neue', Arial, sans-serif;
    color: #0f172a;
    background: #ffffff;
    margin: 0;
    padding: 0;
    font-size: 10.5px;
    line-height: 1.45;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }}

  /* ── Kurumsal Üst Kapak Bandı ── */
  .masthead {{
    position: relative;
    overflow: hidden;
    border-radius: 16px;
    padding: 20px 24px;
    background: linear-gradient(128deg, {BRAND_NAVY} 0%, {BRAND_PRIMARY} 58%, {BRAND_BLUE} 100%);
    color: #ffffff;
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 18px;
    margin-bottom: 12px;
  }}
  .masthead-deco {{
    position: absolute;
    border-radius: 50%;
    pointer-events: none;
  }}
  .masthead-deco.d1 {{
    width: 240px; height: 240px; right: -70px; top: -110px;
    background: rgba(56, 189, 248, 0.22);
  }}
  .masthead-deco.d2 {{
    width: 150px; height: 150px; right: 110px; bottom: -95px;
    border: 18px solid rgba(255, 255, 255, 0.08);
  }}
  .masthead-left {{
    position: relative;
    z-index: 1;
    display: flex;
    align-items: center;
    gap: 16px;
    min-width: 0;
  }}
  .logo-box {{
    min-width: 64px;
    height: 54px;
    padding: 6px 10px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.14);
    border: 1px solid rgba(255, 255, 255, 0.28);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }}
  .brand-logo {{
    max-width: 120px;
    max-height: 40px;
    object-fit: contain;
    display: block;
  }}
  .brand-monogram {{
    font-size: 20px;
    font-weight: 800;
    letter-spacing: 0.04em;
    color: #ffffff;
  }}
  .eyebrow {{
    font-size: 8.5px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #bae6fd;
    margin-bottom: 3px;
  }}
  .masthead h1 {{
    margin: 0;
    font-size: 21px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.15;
    color: #ffffff;
  }}
  .masthead-sub {{
    margin: 4px 0 0;
    font-size: 10px;
    color: rgba(255, 255, 255, 0.86);
  }}
  .masthead-meta {{
    position: relative;
    z-index: 1;
    background: rgba(11, 37, 69, 0.42);
    border: 1px solid rgba(255, 255, 255, 0.2);
    border-radius: 11px;
    padding: 10px 13px;
    min-width: 165px;
    font-size: 9px;
    line-height: 1.65;
    flex-shrink: 0;
  }}
  .masthead-meta strong {{
    color: #bae6fd;
    font-weight: 600;
    margin-right: 4px;
  }}
  .accent-rule {{
    height: 3px;
    border-radius: 999px;
    background: linear-gradient(90deg, {BRAND_PRIMARY}, {BRAND_SKY}, #e2e8f0);
    margin-bottom: 12px;
  }}

  /* ── Filtre Rozet Şeridi ── */
  .filters {{
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin-bottom: 14px;
  }}
  .filters-label {{
    font-size: 8.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #64748b;
    margin-right: 2px;
  }}
  .filter-chip {{
    display: inline-block;
    padding: 3px 9px;
    border-radius: 999px;
    background: #f1f5f9;
    border: 1px solid #dbe4ee;
    color: #334155;
    font-size: 9px;
    font-weight: 600;
  }}

  /* ── KPI Kart Şeridi ── */
  .kpi-grid {{
    display: grid;
    gap: 9px;
    margin-bottom: 14px;
  }}
  .kpi-grid.cols-1 {{ grid-template-columns: repeat(1, minmax(0, 1fr)); max-width: 240px; }}
  .kpi-grid.cols-2 {{ grid-template-columns: repeat(2, minmax(0, 1fr)); }}
  .kpi-grid.cols-3 {{ grid-template-columns: repeat(3, minmax(0, 1fr)); }}
  .kpi-grid.cols-4 {{ grid-template-columns: repeat(4, minmax(0, 1fr)); }}
  .kpi-card {{
    border: 1px solid #e2e8f0;
    border-top: 3px solid {BRAND_PRIMARY};
    border-radius: 11px;
    padding: 11px 13px;
    background: #fafcff;
    break-inside: avoid;
  }}
  .kpi-card.is-sky {{ border-top-color: #0ea5e9; }}
  .kpi-card.is-indigo {{ border-top-color: #4f46e5; }}
  .kpi-card.is-good {{ border-top-color: #10b981; background: #f3fcf8; }}
  .kpi-card.is-warn {{ border-top-color: #f59e0b; background: #fffbf2; }}
  .kpi-card.is-bad {{ border-top-color: #ef4444; background: #fef6f6; }}
  .kpi-card.is-muted {{ border-top-color: #64748b; }}
  .kpi-label {{
    font-size: 8.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: #64748b;
  }}
  .kpi-value {{
    font-size: 20px;
    font-weight: 800;
    color: {BRAND_NAVY};
    letter-spacing: -0.02em;
    line-height: 1.2;
    margin-top: 3px;
    font-variant-numeric: tabular-nums;
  }}
  .kpi-card.is-good .kpi-value {{ color: #047857; }}
  .kpi-card.is-warn .kpi-value {{ color: #b45309; }}
  .kpi-card.is-bad .kpi-value {{ color: #b91c1c; }}
  .kpi-hint {{
    font-size: 8.5px;
    color: #64748b;
    margin-top: 2px;
  }}

  /* ── Özet Görsel Paneller ── */
  .two-col {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
    margin-bottom: 14px;
    break-inside: avoid;
  }}
  .panel {{
    border: 1px solid #e2e8f0;
    border-radius: 12px;
    padding: 12px 14px;
    background: #ffffff;
  }}
  .panel-title {{
    font-size: 9.5px;
    font-weight: 700;
    color: {BRAND_NAVY};
    text-transform: uppercase;
    letter-spacing: 0.05em;
    margin-bottom: 10px;
  }}
  .gauge-row {{ margin-bottom: 9px; }}
  .gauge-row:last-child {{ margin-bottom: 0; }}
  .gauge-head {{
    display: flex;
    justify-content: space-between;
    font-size: 9.5px;
    margin-bottom: 4px;
    color: #334155;
  }}
  .gauge-track {{
    height: 7px;
    border-radius: 999px;
    background: #e9eff7;
    overflow: hidden;
  }}
  .gauge-fill {{
    display: block;
    height: 100%;
    border-radius: 999px;
  }}
  .stacked-bar {{
    display: flex;
    height: 10px;
    border-radius: 999px;
    overflow: hidden;
    background: #e9eff7;
    margin-bottom: 10px;
  }}
  .legend-grid {{
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 5px 10px;
    font-size: 9px;
    color: #334155;
  }}
  .legend-grid i {{
    display: inline-block;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    margin-right: 5px;
    vertical-align: middle;
  }}

  /* ── Bölümler & Tablolar ── */
  .sec {{ margin-top: 14px; }}
  .sec h2 {{
    margin: 0 0 7px;
    font-size: 12px;
    font-weight: 800;
    color: {BRAND_NAVY};
    letter-spacing: -0.01em;
    padding-left: 9px;
    border-left: 3px solid {BRAND_PRIMARY};
    break-after: avoid;
  }}
  .note {{
    margin: 0 0 8px;
    padding: 6px 10px;
    border-radius: 8px;
    background: #f8fafc;
    border: 1px solid #e2e8f0;
    font-size: 9px;
    color: #475569;
  }}
  table {{
    width: 100%;
    border-collapse: separate;
    border-spacing: 0;
    border: 1px solid #dbe4ee;
    border-radius: 10px;
    overflow: hidden;
    font-size: 9.5px;
    margin-bottom: 4px;
  }}
  thead {{ display: table-header-group; }}
  th {{
    background: #eff4fa;
    color: #334155;
    font-size: 8.2px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 7px 9px;
    border-bottom: 1.5px solid #cbd5e1;
    white-space: nowrap;
  }}
  td {{
    padding: 6.5px 9px;
    border-bottom: 1px solid #edf2f7;
    vertical-align: middle;
    color: #1e293b;
  }}
  tbody tr:nth-child(even) td {{ background: #fafcff; }}
  tbody tr:last-child td {{ border-bottom: 0; }}
  tr {{ break-inside: avoid; page-break-inside: avoid; }}
  .col-idx {{ width: 28px; text-align: center; color: #94a3b8; font-variant-numeric: tabular-nums; }}
  .al-left {{ text-align: left; }}
  .al-right {{ text-align: right; font-variant-numeric: tabular-nums; }}
  .al-center {{ text-align: center; }}
  .empty-row {{ text-align: center; padding: 18px; color: #64748b; }}
  .muted {{ color: #94a3b8; }}

  /* ── Rozetler & Satır İçi Barlar ── */
  .badge {{
    display: inline-block;
    padding: 2px 7px;
    border-radius: 999px;
    font-size: 8.2px;
    font-weight: 700;
    white-space: nowrap;
    border: 1px solid transparent;
  }}
  .badge.is-good {{ background: #ecfdf5; color: #047857; border-color: #a7f3d0; }}
  .badge.is-warn {{ background: #fffbeb; color: #b45309; border-color: #fde68a; }}
  .badge.is-bad {{ background: #fef2f2; color: #b91c1c; border-color: #fecaca; }}
  .badge.is-primary {{ background: #e3f0fa; color: {BRAND_PRIMARY}; border-color: #bfdbfe; }}
  .badge.is-muted {{ background: #f1f5f9; color: #64748b; border-color: #e2e8f0; }}

  .bar-cell {{
    display: inline-flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    white-space: nowrap;
  }}
  .bar-val {{
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    min-width: 28px;
    text-align: right;
  }}
  .bar-track {{
    display: inline-block;
    width: 44px;
    height: 5px;
    border-radius: 999px;
    background: #e2e8f0;
    overflow: hidden;
  }}
  .bar-fill {{
    display: block;
    height: 100%;
    border-radius: 999px;
  }}
</style>
</head>
<body>
  <header class="masthead">
    <div class="masthead-deco d1"></div>
    <div class="masthead-deco d2"></div>
    <div class="masthead-left">
      <div class="logo-box">{logo_html}</div>
      <div>
        <div class="eyebrow">KAYNAK YÖNETİMİ · ANALİTİK RAPOR</div>
        <h1>{_esc(title)}</h1>
        <div class="masthead-sub">{_esc(subtitle)}</div>
      </div>
    </div>
    <div class="masthead-meta">
      <div><strong>Kurum:</strong> {_esc(scope_line)}</div>
      <div><strong>Tarih:</strong> {_esc(now)}</div>
      {f'<div><strong>Hazırlayan:</strong> {_esc(creator)}</div>' if creator else ''}
    </div>
  </header>
  <div class="accent-rule"></div>

  <div class="filters">
    <span class="filters-label">Kapsam</span>
    {chips_html}
  </div>

  {body}
</body>
</html>"""


def build_analytics_pdf(request, report_type: str = 'ozet') -> bytes:
    report_type = normalize_report_type(report_type)
    html_doc = build_analytics_html(request, report_type=report_type)
    branding = _resolve_branding(request)
    now = timezone.localtime(timezone.now()).strftime('%d.%m.%Y %H:%M')
    landscape = False
    if report_type == 'ders':
        try:
            matrix = A.lesson_publisher_matrix(request)
            landscape = 8 <= len((matrix or {}).get('publishers') or []) <= 14
        except Exception:
            landscape = False
    return render_html_to_pdf(
        html_doc,
        landscape=landscape,
        footer_template=_footer_template(branding, now),
    )
