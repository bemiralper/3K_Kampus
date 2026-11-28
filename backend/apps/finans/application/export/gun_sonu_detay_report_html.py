"""
Gün Sonu Detay Raporu — modern kurumsal PDF HTML şablonu (yönetici kapağı + analitik iç sayfalar).
"""
from __future__ import annotations

import html
from decimal import Decimal
from typing import Any

from apps.finans.application.export.report_html_template import (
    BRAND_ACCENT,
    BRAND_PRIMARY,
    SOFTWARE_NAME,
    _brand_display,
    _logo_fallback_text,
    _resolve_logo,
)
from apps.finans.application.gun_sonu_finans_helpers import fmt_tl_tr
from apps.finans.application.money import as_money

BAR_COLORS = (
    '#1F3C88',
    '#0262a7',
    '#059669',
    '#d97706',
    '#7c3aed',
    '#0891b2',
    '#64748b',
)


def _esc(value: Any) -> str:
    if value is None or value == '':
        return '—'
    return html.escape(str(value))


def _fmt_tl(amount: Any, *, signed: bool = False) -> str:
    return fmt_tl_tr(amount, signed=signed)


def _num_val(value: Any) -> Decimal:
    return as_money(value or 0)


def _yon_badge(yon: Any) -> str:
    text = str(yon or '—')
    low = text.casefold()
    if 'giriş' in low or 'giris' in low:
        return f'<span class="badge badge-in">▲ {_esc(text)}</span>'
    if 'çıkış' in low or 'cikis' in low:
        return f'<span class="badge badge-out">▼ {_esc(text)}</span>'
    return f'<span class="badge badge-neutral">{_esc(text)}</span>'


def _table(
    headers: list[str],
    rows: list[list[Any]],
    *,
    right_cols: set[int] | None = None,
    total_row: list[Any] | None = None,
    empty_text: str = 'Seçilen gün için bu bölümde kayıt bulunmamaktadır.',
) -> str:
    right_cols = right_cols or set()
    if not rows and not total_row:
        return f'<div class="empty-strip">{_esc(empty_text)}</div>'

    thead = ''.join(
        f'<th class="{"num" if i in right_cols else ""}">{_esc(h)}</th>'
        for i, h in enumerate(headers)
    )
    tbody_parts: list[str] = []
    for row in rows:
        cells = []
        for i, cell in enumerate(row):
            cls = ' class="num"' if i in right_cols else ''
            rendered = cell if isinstance(cell, str) and cell.startswith('<') else _esc(cell)
            cells.append(f'<td{cls}>{rendered}</td>')
        tbody_parts.append(f'<tr>{"".join(cells)}</tr>')

    if total_row:
        t_cells = []
        for i, cell in enumerate(total_row):
            cls_list = ['total-cell']
            if i in right_cols:
                cls_list.append('num')
            rendered = cell if isinstance(cell, str) and cell.startswith('<') else _esc(cell)
            t_cells.append(f'<td class="{" ".join(cls_list)}">{rendered}</td>')
        tbody_parts.append(f'<tr class="total-row">{"".join(t_cells)}</tr>')

    return (
        f'<table class="data-table">'
        f'<thead><tr>{thead}</tr></thead>'
        f'<tbody>{"".join(tbody_parts)}</tbody>'
        f'</table>'
    )


def _section(
    num_badge: str,
    title: str,
    content: str,
    *,
    subtitle: str = '',
    count: int | None = None,
    compact: bool = False,
) -> str:
    count_html = (
        f'<span class="sec-count">{count} kayıt</span>'
        if count is not None
        else ''
    )
    sub_html = f'<span class="sec-sub">{_esc(subtitle)}</span>' if subtitle else ''
    cls = 'section compact-section' if compact else 'section'
    return (
        f'<section class="{cls}">'
        f'<div class="section-head">'
        f'<div class="section-head-left">'
        f'<span class="sec-num">{_esc(num_badge)}</span>'
        f'<div><h3 class="section-title">{_esc(title)}</h3>{sub_html}</div>'
        f'</div>'
        f'{count_html}'
        f'</div>'
        f'{content}'
        f'</section>'
    )


def _payment_distribution_panel(odeme_rows: list[dict[str, Any]]) -> str:
    clean_rows = [r for r in odeme_rows if not r.get('is_total') and r.get('tip') != 'toplam']
    if not clean_rows:
        return '<div class="empty-strip">Seçilen gün için tahsilat kaydı bulunmamaktadır.</div>'

    total_amt = sum((_num_val(r.get('tutar')) for r in clean_rows), Decimal('0'))
    total_cnt = sum(int(r.get('adet') or 0) for r in clean_rows)
    denom = float(total_amt) if total_amt > 0 else 1.0

    bars_html = []
    for idx, r in enumerate(clean_rows):
        tutar = _num_val(r.get('tutar'))
        pct = float(r.get('yuzde')) if r.get('yuzde') is not None else round(float(tutar) * 100.0 / denom, 1)
        width = max(2.0, min(100.0, pct)) if tutar > 0 else 0.0
        color = BAR_COLORS[idx % len(BAR_COLORS)]
        adet = r.get('adet')
        adet_str = f' · {adet} işlem' if adet is not None else ''
        bars_html.append(
            f'<div class="dist-row">'
            f'<div class="dist-top">'
            f'<span class="dist-label"><span class="dist-dot" style="background:{color}"></span>{_esc(r.get("label"))}{_esc(adet_str)}</span>'
            f'<span class="dist-val">{_fmt_tl(tutar)} <small>(%{pct:.1f})</small></span>'
            f'</div>'
            f'<div class="dist-track"><div class="dist-fill" style="width:{width:.1f}%;background:{color}"></div></div>'
            f'</div>'
        )

    bars_html.append(
        f'<div class="dist-total">'
        f'<span>KANAL DAĞILIMI TOPLAMI ({total_cnt} İŞLEM)</span>'
        f'<strong>{_fmt_tl(total_amt)}</strong>'
        f'</div>'
    )
    return f'<div class="dist-list">{"".join(bars_html)}</div>'


def build_gun_sonu_detay_html(report: dict, *, orientation: str = 'landscape') -> str:
    detay = report.get('detay_rapor') or {}
    meta = detay.get('meta') or {}
    kapak = detay.get('kapak') or {}
    ozet = detay.get('ozet') or {}
    finans = detay.get('gunluk_finans_ozeti') or {}
    kasa = detay.get('kasa_ozeti') or {}
    banka = detay.get('banka_hareketleri') or {}
    yo = detay.get('yonetici_ozeti') or {}
    islem_sayilari = detay.get('islem_sayilari') or {}

    page_size = 'A4 landscape' if orientation == 'landscape' else 'A4 portrait'
    logo = _resolve_logo(meta)
    kurum_ad = (meta.get('kurum_ad') or kapak.get('kurum_ad') or '').strip()
    sube_ad = (kapak.get('sube') or meta.get('sube') or 'Tüm Şubeler').strip()
    brand_line = _brand_display(kurum_ad, None if sube_ad == 'Tüm Şubeler' else sube_ad)

    logo_alt = _esc(kurum_ad or SOFTWARE_NAME)
    logo_fallback = _esc(_logo_fallback_text(kurum_ad or SOFTWARE_NAME))
    cover_logo_html = (
        f'<div class="logo-badge"><img src="{logo}" alt="{logo_alt}" class="logo-img" /></div>'
        if logo
        else f'<div class="logo-badge logo-fallback">{logo_fallback}</div>'
    )
    small_logo_html = (
        f'<img src="{logo}" alt="{logo_alt}" class="header-logo" />'
        if logo
        else f'<div class="header-logo-fallback">{logo_fallback}</div>'
    )

    # ── Temel finansal büyüklükler (tek doğruluk kaynağı, kuruş hassasiyetli) ──
    sozlesme_tahsilat = _num_val(ozet.get('toplam_tahsilat'))
    diger_gelir = _num_val(ozet.get('toplam_gelir'))
    toplam_giren = (
        _num_val(ozet.get('toplam_alinan'))
        if ozet.get('toplam_alinan') is not None
        else (sozlesme_tahsilat + diger_gelir)
    )
    cari_bagimsiz = max(Decimal('0'), toplam_giren - sozlesme_tahsilat - diger_gelir)
    toplam_gider = _num_val(ozet.get('toplam_gider'))
    toplam_iade = _num_val(ozet.get('toplam_iade'))
    toplam_cikan = toplam_gider + toplam_iade
    net_sonuc = (
        _num_val(ozet.get('net_gunluk_finansal_sonuc'))
        if ozet.get('net_gunluk_finansal_sonuc') is not None
        else (toplam_giren - toplam_cikan)
    )

    acilis_kasa = _num_val(kasa.get('acilis_kasa'))
    kasa_giris = _num_val(kasa.get('gunluk_giris'))
    kasa_cikis = _num_val(kasa.get('gunluk_cikis'))
    kasa_net_degisim = _num_val(ozet.get('net_nakit_girisi', kasa_giris - kasa_cikis))
    beklenen_kasa = _num_val(kasa.get('beklenen_kasa', acilis_kasa + kasa_net_degisim))

    giren_hint_parts = [
        f'Sözleşme: {_fmt_tl(sozlesme_tahsilat)}',
        f'Diğer Gelir: {_fmt_tl(diger_gelir)}',
    ]
    if cari_bagimsiz > 0:
        giren_hint_parts.append(f'Cari Tahsilat: {_fmt_tl(cari_bagimsiz)}')
    giren_hint = ' · '.join(giren_hint_parts)

    cikan_hint = f'Gider Ödemesi: {_fmt_tl(toplam_gider)} · Öğrenci İadesi: {_fmt_tl(toplam_iade)}'
    net_cls = 'kpi-positive' if net_sonuc >= 0 else 'kpi-negative'
    net_hint = 'Tüm ödeme kanalları dahil (Giren − Çıkan)'
    kasa_degisim_cls = 'kpi-cash-pos' if kasa_net_degisim >= 0 else 'kpi-cash-neg'
    kasa_hint = (
        f'Devreden: {_fmt_tl(acilis_kasa)} · Giriş: +{_fmt_tl(kasa_giris)} · Çıkış: -{_fmt_tl(kasa_cikis)} '
        f'→ Beklenen: {_fmt_tl(beklenen_kasa)}'
    )

    # ── Uyarılar ──
    uyarilar = detay.get('uyarilar') or []
    uyari_html = ''
    if uyarilar:
        items = ''.join(
            f'<div class="alert alert-{_esc(u.get("seviye", "bilgi"))}">'
            f'<span class="alert-dot"></span><span>{_esc(u.get("mesaj", ""))}</span></div>'
            for u in uyarilar
        )
        uyari_html = f'<div class="alerts-stack">{items}</div>'

    # ── Yönetici & Operasyonel özet çipleri ──
    op_chips_data = [
        ('Yeni Öğrenci Kaydı', str(yo.get('yeni_ogrenci', 0))),
        ('Yeni Sözleşme', str(yo.get('yeni_sozlesme', 0))),
        ('Sözleşme Tahsilatı', _fmt_tl(sozlesme_tahsilat)),
        ('Diğer Gelir Tahsilatı', _fmt_tl(diger_gelir)),
        ('Tahsilat İşlem Adedi', str(islem_sayilari.get('tahsilat', len(detay.get('tahsilat_listesi') or [])))),
        ('Bugün Vadeli Bekleyen', _fmt_tl(finans.get('bekleyen_tahsilatlar', yo.get('bekleyen_tahsilatlar', 0)))),
        ('İptal / İade Adedi', f"{yo.get('iptal', 0)} / {islem_sayilari.get('iade', len(detay.get('iade_islemleri') or []))}"),
        ('Kesilen Gelir Belgesi', str(yo.get('kesilen_fatura', 0))),
    ]
    op_chips_html = ''.join(
        f'<div class="op-chip"><span class="op-chip-lbl">{_esc(lbl)}</span>'
        f'<strong class="op-chip-val">{_esc(val)}</strong></div>'
        for lbl, val in op_chips_data
    )

    # ── 4 Ana KPI Kartı (hem kapak vitrininde hem sayfa 2 üstünde net okunur) ──
    kpi_grid_html = f"""
    <div class="kpi-grid">
      <div class="kpi-card kpi-in">
        <div class="kpi-kicker">1 · TOPLAM GİREN (TÜM KANALLAR)</div>
        <div class="kpi-value">{_fmt_tl(toplam_giren)}</div>
        <div class="kpi-sub">{_esc(giren_hint)}</div>
      </div>
      <div class="kpi-card kpi-out">
        <div class="kpi-kicker">2 · TOPLAM ÇIKAN (GİDER + İADE)</div>
        <div class="kpi-value">{_fmt_tl(toplam_cikan)}</div>
        <div class="kpi-sub">{_esc(cikan_hint)}</div>
      </div>
      <div class="kpi-card {net_cls}">
        <div class="kpi-kicker">3 · GÜN SONU NET SONUÇ (GİREN − ÇIKAN)</div>
        <div class="kpi-value">{_fmt_tl(net_sonuc, signed=True)}</div>
        <div class="kpi-sub">{_esc(net_hint)}</div>
      </div>
      <div class="kpi-card kpi-cash {kasa_degisim_cls}">
        <div class="kpi-kicker">4 · FİZİKSEL KASA (NAKİT) DEĞİŞİMİ</div>
        <div class="kpi-value">{_fmt_tl(kasa_net_degisim, signed=True)}</div>
        <div class="kpi-sub">{_esc(kasa_hint)}</div>
      </div>
    </div>
    """

    # ── Ödeme Türü Dağılımı & Kasa-Banka Görsel Panelleri ──
    tahsilat_ozeti_rows = detay.get('tahsilat_ozeti') or (detay.get('odeme_turu_dagilimi') or {}).get('ozet') or []
    dist_panel_html = _payment_distribution_panel(tahsilat_ozeti_rows)

    pos_list = detay.get('pos_hareketleri') or []
    pos_toplam = sum((_num_val(r.get('tutar')) for r in pos_list), Decimal('0'))
    pos_adet = sum(int(r.get('islem_sayisi') or 0) for r in pos_list)
    banka_giris = _num_val(banka.get('banka_girisleri'))
    banka_cikis = _num_val(banka.get('banka_cikislari'))
    banka_net = banka_giris - banka_cikis
    kasadan_bankaya = _num_val(banka.get('kasadan_bankaya', banka.get('eft')))
    bankadan_kasaya = _num_val(banka.get('bankadan_kasaya', banka.get('havale')))

    sayim_badge = (
        f'Fiziksel Sayılan: {_fmt_tl(kasa.get("sayilan_kasa"))} · Sayım Farkı: {_fmt_tl(kasa.get("kasa_farki"), signed=True)}'
        if kasa.get('sayim_yapildi')
        else 'Fiziksel sayım girilmedi — sistem hareketlerinden hesaplanan beklenen bakiye gösterilmektedir.'
    )

    cash_bank_panel_html = f"""
    <div class="cash-flow-strip">
      <div class="cf-step">
        <span class="cf-lbl">GÜNE DEVREDEN KASA</span>
        <strong class="cf-val">{_fmt_tl(acilis_kasa)}</strong>
      </div>
      <div class="cf-op">+</div>
      <div class="cf-step cf-in">
        <span class="cf-lbl">GÜNLÜK NAKİT GİRİŞ</span>
        <strong class="cf-val">{_fmt_tl(kasa_giris)}</strong>
      </div>
      <div class="cf-op">−</div>
      <div class="cf-step cf-out">
        <span class="cf-lbl">GÜNLÜK NAKİT ÇIKIŞ</span>
        <strong class="cf-val">{_fmt_tl(kasa_cikis)}</strong>
      </div>
      <div class="cf-op">=</div>
      <div class="cf-step cf-res">
        <span class="cf-lbl">KASADA BEKLENEN BAKİYE</span>
        <strong class="cf-val">{_fmt_tl(beklenen_kasa)}</strong>
      </div>
    </div>
    <div class="cf-footnote">{_esc(sayim_badge)}</div>
    <div class="mini-bank-grid">
      <div class="mini-stat"><span>Banka Hesap Girişleri</span><strong class="txt-in">{_fmt_tl(banka_giris)}</strong></div>
      <div class="mini-stat"><span>Banka Hesap Çıkışları</span><strong class="txt-out">{_fmt_tl(banka_cikis)}</strong></div>
      <div class="mini-stat"><span>Banka Net Değişim</span><strong>{_fmt_tl(banka_net, signed=True)}</strong></div>
      <div class="mini-stat"><span>POS Tahsilat ({pos_adet} işlem)</span><strong>{_fmt_tl(pos_toplam)}</strong></div>
      <div class="mini-stat"><span>Kasadan Bankaya Yatırılan</span><strong>{_fmt_tl(kasadan_bankaya)}</strong></div>
      <div class="mini-stat"><span>Bankadan Kasaya Çekilen</span><strong>{_fmt_tl(bankadan_kasaya)}</strong></div>
    </div>
    """

    # ── Bölüm 1: Sözleşme Tahsilat Listesi ──
    t_list = detay.get('tahsilat_listesi') or []
    tahsilat_rows = [
        [
            r.get('saat', '—'),
            r.get('sozlesme_no', '—'),
            r.get('makbuz', '—'),
            r.get('ogrenci', '—'),
            r.get('veli', '—'),
            r.get('taksit_no', '—'),
            r.get('odeme_donemi', '—'),
            r.get('odeme_turu', '—'),
            _fmt_tl(r.get('tutar')),
            r.get('personel', '—'),
            r.get('aciklama', '—'),
        ]
        for r in t_list
    ]
    tahsilat_total = (
        ['TOPLAM', f'{len(t_list)} işlem', '', '', '', '', '', '', _fmt_tl(sum((_num_val(r.get('tutar')) for r in t_list), Decimal('0'))), '', '']
        if t_list else None
    )
    sec1 = _section(
        '01',
        'Sözleşme Tahsilat Listesi (Öğrenci / Veli)',
        _table(
            ['Saat', 'Sözleşme No', 'Makbuz No', 'Öğrenci', 'Veli', 'Taksit', 'Dönem', 'Ödeme Yöntemi', 'Tutar', 'İşlemi Yapan', 'Açıklama'],
            tahsilat_rows,
            right_cols={8},
            total_row=tahsilat_total,
        ),
        subtitle='Öğrenci taksit ve sözleşme kapsamında bugün tahsil edilen tutarlar',
        count=len(t_list),
        compact=not t_list,
    )

    # ── Bölüm 2: Diğer Gelir Tahsilat Hareketleri ──
    g_list = detay.get('gelir_hareketleri') or []
    gelir_rows = [
        [
            r.get('saat', '—'),
            r.get('gelir_kodu', '—'),
            r.get('kategori', '—'),
            r.get('kasa', '—'),
            r.get('odeme_turu', '—'),
            r.get('belge_no', '—'),
            r.get('aciklama', '—'),
            _fmt_tl(r.get('tutar')),
            r.get('personel', '—'),
        ]
        for r in g_list
    ]
    gelir_total = (
        ['TOPLAM', f'{len(g_list)} işlem', '', '', '', '', '', _fmt_tl(sum((_num_val(r.get('tutar')) for r in g_list), Decimal('0'))), '']
        if g_list else None
    )
    sec2 = _section(
        '02',
        'Diğer Gelir Tahsilat Hareketleri',
        _table(
            ['Saat', 'Gelir Kodu', 'Kategori', 'Mali Hesap', 'Ödeme Yöntemi', 'Belge No', 'Açıklama', 'Tutar', 'İşlemi Yapan'],
            gelir_rows,
            right_cols={7},
            total_row=gelir_total,
        ),
        subtitle='Sözleşme dışı faturalı / serbest gelir kayıtlarına ait gerçekleşen tahsilatlar',
        count=len(g_list),
        compact=not g_list,
    )

    # ── Bölüm 3: Gider Ödeme Hareketleri ──
    gd_list = detay.get('gider_hareketleri') or []
    gider_rows = [
        [
            r.get('saat', '—'),
            r.get('gider_kodu', '—'),
            r.get('kategori', '—'),
            r.get('cari', '—'),
            r.get('odeme_turu', '—'),
            r.get('kasa', '—'),
            r.get('aciklama', '—'),
            r.get('onaylayan', '—'),
            _fmt_tl(r.get('tutar')),
            r.get('personel', '—'),
        ]
        for r in gd_list
    ]
    gider_total = (
        ['TOPLAM', f'{len(gd_list)} işlem', '', '', '', '', '', '', _fmt_tl(sum((_num_val(r.get('tutar')) for r in gd_list), Decimal('0'))), '']
        if gd_list else None
    )
    sec3 = _section(
        '03',
        'Gider Ödeme Hareketleri',
        _table(
            ['Saat', 'Gider Kodu', 'Kategori', 'Tedarikçi / Cari', 'Ödeme Yöntemi', 'Mali Hesap', 'Açıklama', 'Onaylayan', 'Tutar', 'İşlemi Yapan'],
            gider_rows,
            right_cols={8},
            total_row=gider_total,
        ),
        subtitle='Bugün ödemesi tamamlanan giderler ve verilen çek/senet ödemeleri',
        count=len(gd_list),
        compact=not gd_list,
    )

    # ── Bölüm 4: Kategori Bazlı Gelir & Gider + Günlük Finans Özeti (Yan Yana) ──
    kg_list = [r for r in (detay.get('kategori_gelirler') or []) if not r.get('is_total')]
    kg_total = sum((_num_val(r.get('tutar')) for r in kg_list), Decimal('0'))
    kg_table = _table(
        ['Gelir Kategorisi', 'Tutar'],
        [[r['kategori'], _fmt_tl(r['tutar'])] for r in kg_list],
        right_cols={1},
        total_row=['TOPLAM', _fmt_tl(kg_total)] if kg_list else None,
        empty_text='Kategori bazlı gelir kaydı yok.',
    )

    kd_list = [r for r in (detay.get('kategori_giderler') or []) if not r.get('is_total')]
    kd_total = sum((_num_val(r.get('tutar')) for r in kd_list), Decimal('0'))
    kd_table = _table(
        ['Gider Kategorisi', 'Tutar'],
        [[r['kategori'], _fmt_tl(r['tutar'])] for r in kd_list],
        right_cols={1},
        total_row=['TOPLAM', _fmt_tl(kd_total)] if kd_list else None,
        empty_text='Kategori bazlı gider kaydı yok.',
    )

    finans_rows = [
        ['Bugün Düzenlenen Sözleşme Tutarı (Net)', _fmt_tl(finans.get('toplam_sozlesme_tutari', 0))],
        ['Uygulanan Sözleşme İskontosu', _fmt_tl(finans.get('gunluk_iskonto', 0))],
        ['Sözleşme Tahsilatı (Öğrenci)', _fmt_tl(sozlesme_tahsilat)],
        ['Diğer Gelir Tahsilatı', _fmt_tl(diger_gelir)],
    ]
    if cari_bagimsiz > 0:
        finans_rows.append(['Bağımsız Cari Tahsilatı', _fmt_tl(cari_bagimsiz)])
    finans_rows.extend([
        ['Gider Ödemeleri', _fmt_tl(toplam_gider)],
        ['Öğrenci İade Ödemeleri', _fmt_tl(toplam_iade)],
        ['Bugün Vadeli Bekleyen Tahsilatlar', _fmt_tl(finans.get('bekleyen_tahsilatlar', 0))],
    ])
    finans_table = _table(
        ['Finansal Kalem', 'Tutar'],
        finans_rows,
        right_cols={1},
        total_row=['GÜN SONU NET FİNANSAL SONUÇ', _fmt_tl(net_sonuc, signed=True)],
    )

    sec4 = _section(
        '04',
        'Günlük Finansal Bilanço ve Kategori Analizi',
        f'<div class="three-col-grid">'
        f'<div class="sub-card"><h4>Günlük Finans Özeti</h4>{finans_table}</div>'
        f'<div class="sub-card"><h4>Kategori Bazlı Gelirler</h4>{kg_table}</div>'
        f'<div class="sub-card"><h4>Kategori Bazlı Giderler</h4>{kd_table}</div>'
        f'</div>',
        subtitle='Sözleşme, tahsilat, gider ve kategori bazlı dağılım özeti',
        compact=True,
    )

    # ── Bölüm 5: Fiziksel Kasa Özeti & Kasa Hareket Dökümü ──
    kasa_kalem_rows = [
        ['Güne Devreden Açılış Kasası', _fmt_tl(kasa.get('acilis_kasa'))],
        ['Nakit Sözleşme Tahsilatları (+)', _fmt_tl(kasa.get('nakit_tahsilatlar'))],
        ['Nakit Diğer Gelir Tahsilatları (+)', _fmt_tl(kasa.get('nakit_gelirler'))],
        ['Nakit Gider Ödemeleri (−)', _fmt_tl(kasa.get('nakit_giderler'))],
        ['Nakit Öğrenci İadeleri (−)', _fmt_tl(kasa.get('nakit_iadeler'))],
        ['Manuel Kasa Girişi (+)', _fmt_tl(kasa.get('kasaya_para_girisi'))],
        ['Manuel Kasa Çıkışı (−)', _fmt_tl(kasa.get('kasadan_para_cikisi'))],
        ['Bankadan Kasaya Nakit Çekilen (+)', _fmt_tl(kasa.get('bankadan_kasaya_aktarim'))],
        ['Kasadan Bankaya Nakit Yatırılan (−)', _fmt_tl(kasa.get('bankaya_aktarim'))],
        ['Kasada Beklenen Gün Sonu Bakiyesi', f'<strong>{_fmt_tl(beklenen_kasa)}</strong>'],
        ['Fiziksel Sayılan Kasa Tutarı', 'Sayım Girilmedi' if kasa.get('sayilan_kasa') is None else _fmt_tl(kasa.get('sayilan_kasa'))],
        ['Kasa Sayım Farkı', '—' if not kasa.get('sayim_yapildi') else _fmt_tl(kasa.get('kasa_farki'), signed=True)],
    ]
    kh_list = detay.get('kasa_hareketleri') or []
    kh_rows = [
        [
            r.get('saat', '—'),
            r.get('kasa', '—'),
            _yon_badge(r.get('yon')),
            r.get('kaynak', '—'),
            _fmt_tl(r.get('tutar')),
            r.get('aciklama', '—'),
            r.get('personel', '—'),
        ]
        for r in kh_list
    ]
    kasa_note_html = f'<p class="info-note">{_esc(kasa.get("not"))}</p>' if kasa.get('not') else ''
    sec5 = _section(
        '05',
        'Fiziksel Kasa (Nakit) Özeti ve Kasa Hareketleri',
        f'<div class="two-col-asymmetric">'
        f'<div class="sub-card"><h4>Kasa Mutabakat Tablosu</h4>{_table(["Kasa Kalemi", "Tutar"], kasa_kalem_rows, right_cols={1})}{kasa_note_html}</div>'
        f'<div class="sub-card"><h4>Kasa Bakiye Hareketleri ({len(kh_list)} işlem)</h4>'
        f'{_table(["Saat", "Kasa Hesabı", "Yön", "İşlem Kaynağı", "Tutar", "Açıklama", "Personel"], kh_rows, right_cols={4})}</div>'
        f'</div>',
        subtitle='Yalnızca KASA tipli fiziksel nakit hesaplarına yansıyan giriş, çıkış ve aktarımlar',
        count=len(kh_list),
    )

    # ── Bölüm 6: Banka ve POS Hareketleri ──
    banka_bazli = banka.get('banka_bazli_toplamlar') or []
    banka_detay = banka.get('detay') or []
    banka_ozet_tbl = _table(
        ['Banka Hesabı', 'Giriş', 'Çıkış', 'Net Değişim'],
        [[r['banka'], _fmt_tl(r['giris']), _fmt_tl(r['cikis']), _fmt_tl(r['net'], signed=True)] for r in banka_bazli],
        right_cols={1, 2, 3},
        empty_text='Bugün banka hesaplarında hareket bulunmamaktadır.',
    )
    pos_tbl = _table(
        ['POS / Sanal POS Hesabı', 'Banka', 'Kanal', 'İşlem Sayısı', 'Toplam Tutar'],
        [[r.get('pos_cihazi') or r.get('cihaz_adi') or '—', r.get('banka', '—'), r.get('kart_turu', 'POS'), str(r.get('islem_sayisi', 0)), _fmt_tl(r.get('tutar'))] for r in pos_list],
        right_cols={3, 4},
        total_row=['TOPLAM', '', '', str(pos_adet), _fmt_tl(pos_toplam)] if pos_list else None,
        empty_text='Bugün POS / kredi kartı tahsilatı bulunmamaktadır.',
    )
    banka_detay_html = ''
    if banka_detay:
        b_rows = [
            [r.get('saat', '—'), r.get('banka', '—'), _yon_badge(r.get('yon')), r.get('tur', '—'), _fmt_tl(r.get('tutar')), r.get('aciklama', '—')]
            for r in banka_detay
        ]
        banka_detay_html = (
            f'<div style="margin-top:8px;"><h4>Banka Hesap Hareket Dökümü ({len(banka_detay)} işlem)</h4>'
            f'{_table(["Saat", "Banka Hesabı", "Yön", "Kaynak", "Tutar", "Açıklama"], b_rows, right_cols={4})}</div>'
        )
    sec6 = _section(
        '06',
        'Banka Hesapları ve POS Tahsilat Özeti',
        f'<div class="two-col-grid">'
        f'<div class="sub-card"><h4>Banka Bazlı Günlük Toplamlar</h4>{banka_ozet_tbl}</div>'
        f'<div class="sub-card"><h4>POS Cihazı / Kart Tahsilatları</h4>{pos_tbl}</div>'
        f'</div>{banka_detay_html}',
        subtitle='Banka hesaplarına yansıyan giriş-çıkışlar ve POS cihazı bazlı çekimler',
        count=len(banka_detay) + len(pos_list),
        compact=not banka_detay and not pos_list,
    )

    # ── Bölüm 7: Cari & Öğrenci Hareketleri ──
    cari_list = detay.get('cari_hareketleri') or []
    cari_rows = [
        [r['cari'], _fmt_tl(r['borc']), _fmt_tl(r['alacak']), _fmt_tl(r['bakiye'])]
        for r in cari_list
    ]
    ogr_h = detay.get('ogrenci_hareketleri') or {}
    ogr_oz = ogr_h.get('ozet') or {}
    ogr_summary_pills = (
        f'<div class="op-grid" style="margin-bottom:8px;">'
        f'<div class="op-chip"><span class="op-chip-lbl">Yeni Ön Kayıt</span><strong class="op-chip-val">{ogr_oz.get("yeni_on_kayit", 0)}</strong></div>'
        f'<div class="op-chip"><span class="op-chip-lbl">Yeni Kesin Kayıt</span><strong class="op-chip-val">{ogr_oz.get("yeni_kesin_kayit", 0)}</strong></div>'
        f'<div class="op-chip"><span class="op-chip-lbl">Yeni Sözleşme</span><strong class="op-chip-val">{ogr_oz.get("yeni_sozlesme", 0)}</strong></div>'
        f'<div class="op-chip"><span class="op-chip-lbl">Nakil</span><strong class="op-chip-val">{ogr_oz.get("nakil", 0)}</strong></div>'
        f'<div class="op-chip"><span class="op-chip-lbl">Kayıt İptali / Ayrılan</span><strong class="op-chip-val">{ogr_oz.get("kayit_iptali", 0)} / {ogr_oz.get("ayrilan", 0)}</strong></div>'
        f'</div>'
    )
    ogr_event_rows: list[list[str]] = []
    for r in ogr_h.get('yeni_kesin_kayit') or []:
        ogr_event_rows.append(['Kesin Kayıt', r.get('ogrenci', '—'), r.get('giris_turu', 'Kesin Kayıt'), r.get('tarih', '—')])
    for r in ogr_h.get('yeni_on_kayit') or []:
        ogr_event_rows.append(['Ön Kayıt', r.get('ogrenci', '—'), r.get('giris_turu', 'Ön Kayıt'), r.get('tarih', '—')])
    for r in ogr_h.get('nakil_islemleri') or []:
        ogr_event_rows.append(['Nakil', r.get('ogrenci', '—'), r.get('aciklama', '—'), r.get('tarih', '—')])
    for r in ogr_h.get('kayit_iptalleri') or []:
        ogr_event_rows.append(['Kayıt İptali', r.get('ogrenci', '—'), r.get('aciklama', '—'), r.get('tarih', '—')])
    for r in ogr_h.get('ayrilan_ogrenciler') or []:
        ogr_event_rows.append(['Sözleşme Feshi / Ayrılan', r.get('ogrenci', '—'), r.get('aciklama', '—'), r.get('tarih', '—')])

    sec7 = _section(
        '07',
        'Cari Hesap ve Öğrenci Kayıt Hareketleri',
        f'<div class="two-col-grid">'
        f'<div class="sub-card"><h4>Bugün Hareket Gören Cariler ({len(cari_list)})</h4>'
        f'{_table(["Cari Ünvanı", "Günlük Borç", "Günlük Alacak", "Net Bakiye (Borç−Alacak)"], cari_rows, right_cols={1, 2, 3})}</div>'
        f'<div class="sub-card"><h4>Öğrenci & Sözleşme Hareketleri ({len(ogr_event_rows)})</h4>'
        f'{ogr_summary_pills}'
        f'{_table(["İşlem Türü", "Öğrenci", "Detay / Giriş Türü", "Tarih"], ogr_event_rows, empty_text="Bugün öğrenci kayıt/ayrılış hareketi bulunmamaktadır.")}</div>'
        f'</div>',
        subtitle='Tedarikçi/müşteri cari bakiyeleri ve günlük öğrenci kayıt değişimleri',
        count=len(cari_list) + len(ogr_event_rows),
        compact=not cari_list and not ogr_event_rows,
    )

    # ── Bölüm 8: İptal ve İade İşlemleri ──
    iptal_list = detay.get('iptal_islemleri') or []
    iptal_rows = [
        [
            r.get('saat', '—'),
            r.get('islem_no', '—'),
            r.get('islem_turu') or r.get('tur', '—'),
            _fmt_tl(r.get('eski_tutar', r.get('tutar'))),
            r.get('sebep', '—'),
            r.get('kullanici', '—'),
        ]
        for r in iptal_list
    ]
    iade_list = detay.get('iade_islemleri') or []
    iade_rows = [
        [
            r.get('saat', '—'),
            r.get('ogrenci', '—'),
            r.get('iade_nedeni') or r.get('aciklama', '—'),
            _fmt_tl(r.get('tutar')),
            r.get('kullanici') or r.get('onaylayan', '—'),
        ]
        for r in iade_list
    ]
    sec8 = _section(
        '08',
        'İptal Edilen İşlemler ve Öğrenci İadeleri',
        f'<div class="two-col-grid">'
        f'<div class="sub-card"><h4>İptal Edilen İşlemler ({len(iptal_list)})</h4>'
        f'{_table(["Saat", "İşlem / Belge No", "İşlem Türü", "Tutar", "İptal Nedeni", "İşlemi Yapan"], iptal_rows, right_cols={3})}</div>'
        f'<div class="sub-card"><h4>Öğrenci İade İşlemleri ({len(iade_list)})</h4>'
        f'{_table(["Saat", "Öğrenci", "İade Açıklaması", "İade Tutarı", "İşlemi Yapan"], iade_rows, right_cols={3})}</div>'
        f'</div>',
        subtitle='Denetim gerektiren iptal kayıtları ve geri ödemeler',
        count=len(iptal_list) + len(iade_list),
        compact=not iptal_list and not iade_list,
    )

    # ── Bölüm 9: Personel Performans & Kullanıcı İşlem Dökümü ──
    perf_list = detay.get('personel_performans') or []
    perf_rows = [
        [
            r.get('personel', '—'),
            str(r.get('tahsilat_sayisi', 0)),
            _fmt_tl(r.get('tahsilat_tutari', 0)),
            str(r.get('gelir_sayisi', 0)),
            str(r.get('gider_sayisi', 0)),
            str(r.get('iade_sayisi', 0)),
            str(r.get('iptal_sayisi', 0)),
            str(r.get('toplam_islem', 0)),
        ]
        for r in perf_list
    ]
    kullanici_blocks = []
    for block in detay.get('kullanici_islem_detayi') or []:
        urows = [
            [i.get('saat', '—'), i.get('tur', '—'), i.get('aciklama', '—'), _fmt_tl(i.get('tutar'))]
            for i in block.get('islemler') or []
        ]
        if block.get('giren_toplam') is not None or block.get('cikan_toplam') is not None:
            ozet_lbl = (
                f"{_esc(block.get('adet', 0))} işlem · "
                f"Giren: {_fmt_tl(block.get('giren_toplam', 0))} · "
                f"Çıkan: {_fmt_tl(block.get('cikan_toplam', 0))}"
            )
        else:
            ozet_lbl = f"{_esc(block.get('adet', 0))} işlem · İşlem Hacmi: {_fmt_tl(block.get('toplam', 0))}"
        kullanici_blocks.append(
            f'<div class="user-block">'
            f'<div class="user-block-head">'
            f'<strong>{_esc(block.get("personel"))}</strong>'
            f'<span>{ozet_lbl}</span>'
            f'</div>'
            f'{_table(["Saat", "İşlem Türü", "Açıklama / Belge", "Tutar"], urows, right_cols={3})}'
            f'</div>'
        )
    kullanici_detay_html = ''.join(kullanici_blocks) if kullanici_blocks else '<div class="empty-strip">Kullanıcı bazlı işlem kaydı bulunmamaktadır.</div>'
    sec9 = _section(
        '09',
        'Personel Performansı ve Kullanıcı Bazlı İşlem Dökümü',
        (
            f'<div style="margin-bottom:10px;">'
            f'{_table(["Personel", "Sözleşme Tahsilat Adedi", "Sözleşme Tahsilat Tutarı", "Gelir İşlemi", "Gider İşlemi", "İade", "İptal", "Toplam İşlem"], perf_rows, right_cols={1, 2, 3, 4, 5, 6, 7})}'
            f'</div>'
            if perf_rows else ''
        ) + kullanici_detay_html,
        subtitle='İşlemi kaydeden personel bazında günlük işlem hacmi ve hareket listesi',
        count=len(perf_list),
        compact=not perf_rows and not kullanici_blocks,
    )

    # ── Bölüm 10: Gün Sonu Notları & Rapor Kimlik Bilgileri ──
    sistem = detay.get('sistem') or {}
    olusturulma_val = (
        sistem.get('olusturulma_tarihi')
        or sistem.get('olusturma_tarihi')
        or meta.get('olusturulma')
        or '—'
    )
    notlar_raw = (detay.get('notlar') or '').strip()
    notlar_box = (
        f'<div class="notes-box">{_esc(notlar_raw)}</div>'
        if notlar_raw
        else '<div class="empty-strip">Bu rapor için ek gün sonu notu girilmemiştir.</div>'
    )
    sys_rows = [
        ['Kurum', kurum_ad or '—'],
        ['Şube Kapsamı', sistem.get('sube') or sube_ad],
        ['Rapor İş Günü', sistem.get('tarih') or meta.get('tarih', '—')],
        ['Raporu Hazırlayan', sistem.get('raporu_olusturan') or meta.get('hazirlayan', '—')],
        ['Oluşturulma Tarihi ve Saati', olusturulma_val],
    ]
    sec10 = _section(
        '10',
        'Gün Sonu Notları ve Rapor Kimlik Bilgileri',
        f'<div class="two-col-grid">'
        f'<div class="sub-card"><h4>Yönetici / Muhasebe Notları</h4>{notlar_box}</div>'
        f'<div class="sub-card"><h4>Rapor Kimliği & Denetim Bilgisi</h4>{_table(["Bilgi Alanı", "Değer"], sys_rows)}</div>'
        f'</div>',
        compact=True,
    )

    rapor_baslik = kapak.get('baslik') or meta.get('baslik') or 'GÜN SONU DETAY RAPORU'
    rapor_tarih = kapak.get('tarih') or meta.get('tarih') or '—'
    hazirlayan_str = kapak.get('hazirlayan') or meta.get('hazirlayan') or 'Sistem'

    return f"""<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="utf-8" />
  <title>{_esc(rapor_baslik)} — {_esc(rapor_tarih)}</title>
  <style>
    @page {{
      size: {page_size};
      margin: 10mm 8mm 15mm 8mm;
    }}
    * {{ box-sizing: border-box; }}
    html, body {{
      margin: 0;
      padding: 0;
      height: auto;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Segoe UI', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', Arial, sans-serif;
      font-size: 8.8px;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }}

    /* ═══ KAPAK SAYFASI (YÖNETİCİ VİTRİNİ) ═══ */
    .cover-page {{
      page-break-after: always;
      break-after: page;
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding-top: 2px;
    }}
    .cover-hero {{
      background: linear-gradient(135deg, #0c1f4a 0%, {BRAND_PRIMARY} 55%, #0262a7 100%);
      color: #ffffff;
      border-radius: 16px;
      padding: 22px 26px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 20px;
      position: relative;
      overflow: hidden;
    }}
    .cover-hero::after {{
      content: "";
      position: absolute;
      right: -40px;
      top: -50px;
      width: 220px;
      height: 220px;
      border-radius: 50%;
      background: rgba(255, 255, 255, 0.06);
      pointer-events: none;
    }}
    .cover-hero-left {{
      display: flex;
      align-items: center;
      gap: 18px;
      z-index: 1;
    }}
    .logo-badge {{
      width: 68px;
      height: 68px;
      border-radius: 16px;
      background: #ffffff;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 8px;
      flex-shrink: 0;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
    }}
    .logo-img {{
      max-width: 100%;
      max-height: 100%;
      object-fit: contain;
    }}
    .logo-fallback {{
      color: {BRAND_PRIMARY};
      font-weight: 900;
      font-size: 22px;
      letter-spacing: 0.02em;
    }}
    .cover-kicker {{
      display: inline-block;
      font-size: 8.5px;
      font-weight: 800;
      letter-spacing: 0.12em;
      text-transform: uppercase;
      color: #bfdbfe;
      background: rgba(255, 255, 255, 0.12);
      border: 1px solid rgba(255, 255, 255, 0.2);
      padding: 3px 9px;
      border-radius: 999px;
      margin-bottom: 6px;
    }}
    .cover-title {{
      margin: 0;
      font-size: 24px;
      font-weight: 900;
      letter-spacing: -0.01em;
      color: #ffffff;
      line-height: 1.15;
    }}
    .cover-brand {{
      margin-top: 5px;
      font-size: 12.5px;
      font-weight: 600;
      color: #e2e8f0;
    }}
    .cover-date-box {{
      background: rgba(255, 255, 255, 0.12);
      border: 1px solid rgba(255, 255, 255, 0.24);
      border-radius: 14px;
      padding: 12px 18px;
      text-align: right;
      z-index: 1;
      flex-shrink: 0;
    }}
    .cover-date-lbl {{
      display: block;
      font-size: 8px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #bfdbfe;
    }}
    .cover-date-val {{
      display: block;
      font-size: 19px;
      font-weight: 900;
      color: #ffffff;
      margin-top: 2px;
      font-variant-numeric: tabular-nums;
    }}
    .cover-date-sub {{
      display: block;
      font-size: 8.5px;
      color: #dbeafe;
      margin-top: 3px;
    }}

    /* Meta şeridi */
    .meta-strip {{
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 8px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 10px 14px;
    }}
    .meta-cell {{
      border-right: 1px solid #e2e8f0;
      padding-right: 10px;
    }}
    .meta-cell:last-child {{
      border-right: none;
      padding-right: 0;
    }}
    .meta-lbl {{
      display: block;
      font-size: 7.5px;
      font-weight: 800;
      color: #64748b;
      text-transform: uppercase;
      letter-spacing: 0.06em;
    }}
    .meta-val {{
      display: block;
      font-size: 10.5px;
      font-weight: 700;
      color: #0f172a;
      margin-top: 2px;
    }}

    /* Ana KPI Kartları */
    .kpi-grid {{
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 10px;
    }}
    .kpi-card {{
      border-radius: 12px;
      padding: 12px 14px;
      border: 1px solid #e2e8f0;
      background: #ffffff;
      position: relative;
      overflow: hidden;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .kpi-card::before {{
      content: "";
      position: absolute;
      left: 0;
      top: 0;
      bottom: 0;
      width: 4.5px;
    }}
    .kpi-in {{ background: linear-gradient(180deg, #ecfdf5 0%, #ffffff 65%); border-color: #a7f3d0; }}
    .kpi-in::before {{ background: #059669; }}
    .kpi-in .kpi-value {{ color: #047857; }}

    .kpi-out {{ background: linear-gradient(180deg, #fef2f2 0%, #ffffff 65%); border-color: #fecaca; }}
    .kpi-out::before {{ background: #dc2626; }}
    .kpi-out .kpi-value {{ color: #b91c1c; }}

    .kpi-positive {{ background: linear-gradient(180deg, #eff6ff 0%, #ffffff 65%); border-color: #93c5fd; }}
    .kpi-positive::before {{ background: {BRAND_PRIMARY}; }}
    .kpi-positive .kpi-value {{ color: {BRAND_PRIMARY}; }}

    .kpi-negative {{ background: linear-gradient(180deg, #fff1f2 0%, #ffffff 65%); border-color: #fda4af; }}
    .kpi-negative::before {{ background: #e11d48; }}
    .kpi-negative .kpi-value {{ color: #be123c; }}

    .kpi-cash {{ background: linear-gradient(180deg, #f5f3ff 0%, #ffffff 65%); border-color: #ddd6fe; }}
    .kpi-cash::before {{ background: #6d28d9; }}
    .kpi-cash-pos .kpi-value {{ color: #5b21b6; }}
    .kpi-cash-neg .kpi-value {{ color: #9333ea; }}

    .kpi-kicker {{
      font-size: 7.5px;
      font-weight: 800;
      letter-spacing: 0.05em;
      color: #475569;
      text-transform: uppercase;
    }}
    .kpi-value {{
      font-size: 17px;
      font-weight: 900;
      margin: 4px 0 3px;
      letter-spacing: -0.02em;
      font-variant-numeric: tabular-nums;
    }}
    .kpi-sub {{
      font-size: 7.5px;
      color: #64748b;
      line-height: 1.35;
    }}

    /* Operasyonel özet çipleri */
    .cover-section-lbl {{
      font-size: 9px;
      font-weight: 800;
      color: {BRAND_PRIMARY};
      text-transform: uppercase;
      letter-spacing: 0.06em;
      margin: 2px 0 -4px;
    }}
    .op-grid {{
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 7px;
    }}
    .op-chip {{
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 9px;
      padding: 7px 10px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
    }}
    .op-chip-lbl {{
      font-size: 7.8px;
      font-weight: 600;
      color: #475569;
    }}
    .op-chip-val {{
      font-size: 10px;
      font-weight: 800;
      color: #0f172a;
      font-variant-numeric: tabular-nums;
    }}

    .cover-guide {{
      background: #f8fafc;
      border-left: 3.5px solid {BRAND_ACCENT};
      border-radius: 0 10px 10px 0;
      padding: 8px 12px;
      font-size: 8px;
      color: #475569;
      line-height: 1.45;
    }}
    .cover-guide strong {{ color: #0f172a; }}

    /* Uyarılar */
    .alerts-stack {{
      display: flex;
      flex-direction: column;
      gap: 5px;
    }}
    .alert {{
      display: flex;
      align-items: center;
      gap: 7px;
      font-size: 8.2px;
      font-weight: 600;
      padding: 6px 10px;
      border-radius: 8px;
    }}
    .alert-dot {{
      width: 6px;
      height: 6px;
      border-radius: 50%;
      flex-shrink: 0;
    }}
    .alert-kritik {{ background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }}
    .alert-kritik .alert-dot {{ background: #dc2626; }}
    .alert-uyari {{ background: #fffbeb; color: #92400e; border: 1px solid #fde68a; }}
    .alert-uyari .alert-dot {{ background: #d97706; }}
    .alert-bilgi {{ background: #eff6ff; color: #1e40af; border: 1px solid #bfdbfe; }}
    .alert-bilgi .alert-dot {{ background: #2563eb; }}

    /* ═══ İÇ SAYFA ÜST BİLGİSİ & ANALİTİK PANELLER ═══ */
    .page-header {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 8px;
      margin-bottom: 12px;
      border-bottom: 2px solid {BRAND_PRIMARY};
    }}
    .page-header-left {{
      display: flex;
      align-items: center;
      gap: 9px;
    }}
    .header-logo {{
      width: 28px;
      height: 28px;
      object-fit: contain;
    }}
    .header-logo-fallback {{
      width: 26px;
      height: 26px;
      border-radius: 7px;
      background: {BRAND_PRIMARY};
      color: #ffffff;
      font-weight: 800;
      font-size: 10px;
      display: flex;
      align-items: center;
      justify-content: center;
    }}
    .page-header-brand {{
      font-size: 10px;
      font-weight: 800;
      color: {BRAND_PRIMARY};
    }}
    .page-header-sub {{
      font-size: 8px;
      color: #64748b;
    }}
    .page-header-right {{
      text-align: right;
      font-size: 8.5px;
      font-weight: 700;
      color: #334155;
    }}

    .overview-grid {{
      display: grid;
      grid-template-columns: 1fr 1.15fr;
      gap: 10px;
      margin-bottom: 14px;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .panel-card {{
      border: 1px solid #e2e8f0;
      border-radius: 12px;
      padding: 10px 12px;
      background: #ffffff;
    }}
    .panel-card-title {{
      margin: 0 0 8px;
      font-size: 9.5px;
      font-weight: 800;
      color: {BRAND_PRIMARY};
      text-transform: uppercase;
      letter-spacing: 0.04em;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }}
    .panel-card-title small {{
      font-size: 7.5px;
      font-weight: 600;
      color: #64748b;
      text-transform: none;
      letter-spacing: 0;
    }}

    /* Ödeme dağılım çubukları */
    .dist-list {{ display: flex; flex-direction: column; gap: 6px; }}
    .dist-row {{ display: flex; flex-direction: column; gap: 2px; }}
    .dist-top {{ display: flex; justify-content: space-between; align-items: baseline; font-size: 8.2px; }}
    .dist-label {{ font-weight: 700; color: #334155; display: inline-flex; align-items: center; gap: 5px; }}
    .dist-dot {{ width: 7px; height: 7px; border-radius: 50%; display: inline-block; }}
    .dist-val {{ font-weight: 800; color: #0f172a; font-variant-numeric: tabular-nums; }}
    .dist-val small {{ font-weight: 600; color: #64748b; }}
    .dist-track {{ height: 6px; background: #f1f5f9; border-radius: 999px; overflow: hidden; }}
    .dist-fill {{ height: 100%; border-radius: 999px; }}
    .dist-total {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 4px;
      padding-top: 6px;
      border-top: 1.5px solid {BRAND_PRIMARY};
      font-size: 8px;
      font-weight: 800;
      color: #475569;
    }}
    .dist-total strong {{ font-size: 10.5px; color: {BRAND_PRIMARY}; font-variant-numeric: tabular-nums; }}

    /* Nakit Kasa Akış Şeması */
    .cash-flow-strip {{
      display: flex;
      align-items: stretch;
      gap: 4px;
    }}
    .cf-step {{
      flex: 1;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 6px 7px;
      text-align: center;
    }}
    .cf-lbl {{ display: block; font-size: 6.8px; font-weight: 800; color: #64748b; letter-spacing: 0.03em; }}
    .cf-val {{ display: block; font-size: 10px; font-weight: 800; color: #0f172a; margin-top: 2px; font-variant-numeric: tabular-nums; }}
    .cf-in .cf-val {{ color: #059669; }}
    .cf-out .cf-val {{ color: #dc2626; }}
    .cf-res {{ background: #eff6ff; border-color: #93c5fd; }}
    .cf-res .cf-val {{ color: {BRAND_PRIMARY}; }}
    .cf-op {{ display: flex; align-items: center; font-weight: 900; font-size: 11px; color: #94a3b8; padding: 0 1px; }}
    .cf-footnote {{ font-size: 7.3px; color: #64748b; margin: 5px 0 7px; font-style: italic; }}

    .mini-bank-grid {{
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 5px;
    }}
    .mini-stat {{
      background: #f8fafc;
      border: 1px solid #eef2f7;
      border-radius: 7px;
      padding: 5px 7px;
    }}
    .mini-stat span {{ display: block; font-size: 7px; color: #64748b; font-weight: 600; }}
    .mini-stat strong {{ display: block; font-size: 9px; color: #0f172a; font-weight: 800; margin-top: 1px; font-variant-numeric: tabular-nums; }}
    .txt-in {{ color: #059669 !important; }}
    .txt-out {{ color: #dc2626 !important; }}

    /* ═══ DETAY BÖLÜMLERİ & TABLOLAR ═══ */
    .section {{
      margin-bottom: 13px;
    }}
    .compact-section {{
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .section-head {{
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      margin-bottom: 6px;
      padding-bottom: 4px;
      border-bottom: 1.5px solid #e2e8f0;
      break-after: avoid;
      page-break-after: avoid;
    }}
    .section-head-left {{
      display: flex;
      align-items: center;
      gap: 8px;
    }}
    .sec-num {{
      background: {BRAND_PRIMARY};
      color: #ffffff;
      font-size: 8px;
      font-weight: 800;
      padding: 2.5px 6.5px;
      border-radius: 6px;
      letter-spacing: 0.04em;
    }}
    .section-title {{
      margin: 0;
      font-size: 10px;
      font-weight: 800;
      color: #0f172a;
    }}
    .sec-sub {{
      display: block;
      font-size: 7.4px;
      color: #64748b;
    }}
    .sec-count {{
      font-size: 7.5px;
      font-weight: 700;
      color: {BRAND_PRIMARY};
      background: #eff6ff;
      border: 1px solid #bfdbfe;
      border-radius: 999px;
      padding: 2px 8px;
    }}

    .two-col-grid {{
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 10px;
      align-items: start;
    }}
    .two-col-asymmetric {{
      display: grid;
      grid-template-columns: 0.9fr 1.35fr;
      gap: 10px;
      align-items: start;
    }}
    .three-col-grid {{
      display: grid;
      grid-template-columns: 1.2fr 0.9fr 0.9fr;
      gap: 10px;
      align-items: start;
    }}
    .sub-card {{
      border: 1px solid #e2e8f0;
      border-radius: 9px;
      padding: 8px 9px;
      background: #ffffff;
    }}
    .sub-card h4, h4 {{
      margin: 0 0 6px;
      font-size: 8.5px;
      font-weight: 800;
      color: #334155;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }}

    table.data-table {{
      width: 100%;
      border-collapse: collapse;
      font-size: 8px;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      overflow: hidden;
    }}
    table.data-table thead {{
      display: table-header-group;
    }}
    table.data-table tr {{
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    table.data-table thead th {{
      background: #1e3a8a;
      color: #ffffff;
      padding: 5px 6px;
      text-align: left;
      font-size: 7.2px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.03em;
    }}
    table.data-table thead th.num {{
      text-align: right;
    }}
    table.data-table tbody td {{
      padding: 4.5px 6px;
      border-bottom: 1px solid #eef2f7;
      vertical-align: middle;
      color: #1e293b;
    }}
    table.data-table tbody tr:nth-child(even) {{
      background: #f8fafc;
    }}
    table.data-table td.num {{
      text-align: right;
      font-variant-numeric: tabular-nums;
      font-weight: 600;
      white-space: nowrap;
    }}
    table.data-table tr.total-row td {{
      background: #eff6ff !important;
      border-top: 1.5px solid #93c5fd;
      font-weight: 800;
      color: {BRAND_PRIMARY};
    }}

    .badge {{
      display: inline-block;
      padding: 1.5px 6px;
      border-radius: 999px;
      font-size: 7px;
      font-weight: 800;
      white-space: nowrap;
    }}
    .badge-in {{ background: #dcfce7; color: #166534; }}
    .badge-out {{ background: #fee2e2; color: #991b1b; }}
    .badge-neutral {{ background: #f1f5f9; color: #475569; }}

    .empty-strip {{
      background: #f8fafc;
      border: 1px dashed #cbd5e1;
      border-radius: 7px;
      padding: 7px 10px;
      font-size: 7.8px;
      color: #64748b;
      font-style: italic;
    }}
    .info-note {{
      margin: 6px 0 0;
      font-size: 7.5px;
      color: #64748b;
      font-style: italic;
    }}
    .notes-box {{
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-radius: 8px;
      padding: 9px 11px;
      font-size: 8.5px;
      color: #78350f;
      white-space: pre-wrap;
      min-height: 44px;
    }}
    .user-block {{
      margin-bottom: 8px;
      break-inside: avoid;
      page-break-inside: avoid;
    }}
    .user-block-head {{
      display: flex;
      justify-content: space-between;
      align-items: center;
      background: #f1f5f9;
      border: 1px solid #e2e8f0;
      border-bottom: none;
      border-radius: 7px 7px 0 0;
      padding: 4.5px 8px;
      font-size: 8px;
      color: #0f172a;
    }}
    .user-block-head span {{
      font-weight: 700;
      color: {BRAND_PRIMARY};
    }}
  </style>
</head>
<body>

  <!-- ═══ SAYFA 1: PRESTİJLİ YÖNETİCİ KAPAĞI & ÖZET VİTRİNİ ═══ -->
  <div class="cover-page">
    <div class="cover-hero">
      <div class="cover-hero-left">
        {cover_logo_html}
        <div>
          <span class="cover-kicker">{_esc(SOFTWARE_NAME)} · FİNANS &amp; MUHASEBE DENETİM BELGESİ</span>
          <h1 class="cover-title">{_esc(rapor_baslik)}</h1>
          <div class="cover-brand">{_esc(brand_line or kurum_ad or SOFTWARE_NAME)}</div>
        </div>
      </div>
      <div class="cover-date-box">
        <span class="cover-date-lbl">RAPOR İŞ GÜNÜ</span>
        <span class="cover-date-val">{_esc(rapor_tarih)}</span>
        <span class="cover-date-sub">Gün Kapanış &amp; Mutabakat</span>
      </div>
    </div>

    <div class="meta-strip">
      <div class="meta-cell">
        <span class="meta-lbl">Kurum</span>
        <span class="meta-val">{_esc(kurum_ad)}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-lbl">Şube Kapsamı</span>
        <span class="meta-val">{_esc(sube_ad)}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-lbl">Raporu Hazırlayan</span>
        <span class="meta-val">{_esc(hazirlayan_str)}</span>
      </div>
      <div class="meta-cell">
        <span class="meta-lbl">Oluşturulma Zamanı</span>
        <span class="meta-val">{_esc(olusturulma_val)}</span>
      </div>
    </div>

    <div class="cover-section-lbl">Günün Finansal Özeti</div>
    {kpi_grid_html}

    {uyari_html}

    <div class="cover-section-lbl">Yönetici Operasyon Özeti</div>
    <div class="op-grid">
      {op_chips_html}
    </div>

    <div class="cover-guide">
      <strong>Okuma Rehberi:</strong>
      <strong>Gün Sonu Net Sonuç ({_fmt_tl(net_sonuc, signed=True)})</strong>, nakit, POS/kredi kartı ve banka havalesi dahil kuruma bugün giren tüm tahsilatlardan ({_fmt_tl(toplam_giren)}) bugünkü gider ve iade çıkışlarının ({_fmt_tl(toplam_cikan)}) düşülmesiyle hesaplanır.
      <strong>Fiziksel Kasa Değişimi ({_fmt_tl(kasa_net_degisim, signed=True)})</strong> ise yalnızca nakit kasa çekmecesine giren ({_fmt_tl(kasa_giris)}) ve nakit kasadan çıkan ({_fmt_tl(kasa_cikis)}) fiziki nakit farkını gösterir; POS ve banka hareketleri bu kaleme dahil değildir.
    </div>
  </div>

  <!-- ═══ SAYFA 2+: DETAYLI FİNANSAL ANALİZ VE HAREKET DÖKÜMLERİ ═══ -->
  <div class="page-header">
    <div class="page-header-left">
      {small_logo_html}
      <div>
        <div class="page-header-brand">{_esc(brand_line or kurum_ad)}</div>
        <div class="page-header-sub">Gün Sonu Detaylı Kapanış ve Hareket Dökümü</div>
      </div>
    </div>
    <div class="page-header-right">
      <div>İş Günü: {_esc(rapor_tarih)}</div>
      <div style="font-size:7.5px;color:#64748b;font-weight:600;">Hazırlayan: {_esc(hazirlayan_str)}</div>
    </div>
  </div>

  <div class="overview-grid">
    <div class="panel-card">
      <h3 class="panel-card-title">Ödeme Yöntemi Dağılımı <small>Tahsilat kanalları</small></h3>
      {dist_panel_html}
    </div>
    <div class="panel-card">
      <h3 class="panel-card-title">Fiziksel Kasa Akışı &amp; Banka / POS Özeti <small>Nakit + Banka</small></h3>
      {cash_bank_panel_html}
    </div>
  </div>

  {sec1}
  {sec2}
  {sec3}
  {sec4}
  {sec5}
  {sec6}
  {sec7}
  {sec8}
  {sec9}
  {sec10}

</body>
</html>"""
