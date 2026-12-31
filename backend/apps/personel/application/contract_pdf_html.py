"""Personel sözleşme belgesi — sunucu tarafı HTML (Playwright / PdfExportService).

Beyaz antetli, #0061a6 mimari vurgulu, editoryal A4 belge tasarımı.
Yatay 7 günlük çalışma şeridi ile 11+ aylık karma sözleşmeler dahi tek
A4 sayfasına rahatça yerleşir.
"""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from apps.personel.application.contract_calc_service import (
    format_calisma_suresi_ay,
    sozlesme_belge_basligi,
)
from apps.personel.application.pdf_doc_theme import (
    BRAND,
    BRAND_BORDER,
    BRAND_SOFT,
    INK,
    INK_2,
    LINE,
    LINE_STRONG,
    MUTED,
    SURFACE,
    base_doc_css,
    esc,
    fmt_gun,
    fmt_iban,
    fmt_tarih,
    fmt_tl,
    render_letterhead,
    status_pill_html,
)

GUN_KISA = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz']
GUN_ADLARI = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar']


def _sgk_gun(data: dict) -> int:
    """0 veya boş sigorta günü belgede gösterilmez."""
    raw = data.get('sgk_gun')
    if raw in (None, ''):
        return 0
    try:
        n = int(raw)
    except (TypeError, ValueError):
        return 0
    return n if n > 0 else 0


def _kv_rows(rows: list[tuple[str, Any]], *, drop_empty: bool = False) -> str:
    kept = []
    for label, value in rows:
        if drop_empty and value in (None, '', '—'):
            continue
        kept.append(f'<tr><th>{esc(label)}</th><td>{value}</td></tr>')
    return ''.join(kept)


def _durum_tone(durum_raw: str) -> str:
    if durum_raw == 'AKTIF':
        return 'good'
    if durum_raw in ('FESHEDILDI', 'IPTAL'):
        return 'danger'
    if durum_raw in ('PASIF', 'ASKIDA', 'TASLAK'):
        return 'warn'
    return 'neutral'


def build_personel_sozlesme_html(data: dict) -> str:
    kurum = data.get('kurum') or {}
    kurum_ad = str(kurum.get('ad') or data.get('sube_ad') or 'Kurum').strip()
    tur = str(data.get('sozlesme_turu_display') or data.get('sozlesme_turu') or '—')
    tur_raw = data.get('sozlesme_turu') or ''
    belge_basligi = (
        data.get('belge_basligi')
        or sozlesme_belge_basligi(
            gorev_snapshot=data.get('gorev_snapshot') or '',
            brans_snapshot=data.get('brans_snapshot') or '',
            rol_kodu=data.get('rol_kodu') or '',
            rol_ad=data.get('rol_ad') or '',
        )
    )
    duzenlenme = fmt_tarih(data.get('duzenlenme_tarihi') or data.get('baslangic_tarihi'))
    egitim_yili = esc(data.get('egitim_yili_display'))
    sozlesme_no = str(data.get('sozlesme_no') or '—')
    dogrulama = str(data.get('dogrulama_kodu') or '—')

    ders_ucretli = tur_raw == 'DERS_UCRETLI'
    sgk = _sgk_gun(data)
    show_maas = (not ders_ucretli) and tur_raw in ('TAM_ZAMANLI', 'KARMA')
    show_mesai = not ders_ucretli

    sure = format_calisma_suresi_ay(
        (data.get('ozet') or {}).get('toplam_calisma_suresi_ay')
        or data.get('toplam_calisma_suresi_ay')
        or 0
    )
    haftalik_gun = fmt_gun(data.get('haftalik_calisma_gun_sayisi'))

    # Üst antet
    letterhead = render_letterhead(
        eyebrow=f'3K Kampüs · {belge_basligi}',
        title=belge_basligi,
        subtitle=f'{kurum_ad} · Düzenleme: {duzenlenme} · Eğitim yılı: {egitim_yili}',
        kurum_id=data.get('kurum_id') or kurum.get('id'),
        sube_id=data.get('sube_id'),
        primary_badge=('Sözleşme No', sozlesme_no),
        badge_lines=[('Doğrulama', dogrulama)],
    )

    # Taraflar
    brans_gorev = ' · '.join(
        x for x in (data.get('brans_snapshot'), data.get('gorev_snapshot')) if x
    )
    sube_ad = str(data.get('sube_ad') or '').strip()
    dept_ad = str(data.get('departman_snapshot') or '').strip()
    iban_fmt = fmt_iban(data.get('personel_iban'))

    isveren_rows = _kv_rows([
        ('Kurum', esc(kurum_ad)),
        ('Şube', esc(sube_ad) if (sube_ad and sube_ad != kurum_ad) else ''),
        ('Adres', esc(kurum.get('adres')) if kurum.get('adres') else ''),
        ('Telefon', esc(kurum.get('telefon_sabit')) if kurum.get('telefon_sabit') else ''),
    ], drop_empty=True)

    personel_rows = _kv_rows([
        ('Ad soyad', esc(data.get('personel_ad'))),
        ('TC kimlik no', f'<span class="mono">{esc(data.get("personel_tc"))}</span>' if data.get('personel_tc') else ''),
        ('Personel no', f'<span class="mono">{esc(data.get("personel_no_snapshot"))}</span>' if data.get('personel_no_snapshot') else ''),
        ('Branş / görev', esc(brans_gorev) if brans_gorev else ''),
        ('Departman', esc(dept_ad) if (dept_ad and dept_ad != kurum_ad) else ''),
        ('IBAN', f'<span class="mono">{esc(iban_fmt)}</span>' if iban_fmt else ''),
    ], drop_empty=True)

    # KPI Özet şeridi
    kpi_cards: list[str] = [
        f'<div class="kpi"><div class="kpi-lbl">Çalışma Tipi</div>'
        f'<div class="kpi-val" style="font-size:8.3pt;">{esc(tur)}</div></div>',
        f'<div class="kpi"><div class="kpi-lbl">Sözleşme Süresi</div>'
        f'<div class="kpi-val">{esc(sure)}</div>'
        f'<div class="kpi-sub">{fmt_tarih(data.get("baslangic_tarihi"))} – {fmt_tarih(data.get("bitis_tarihi"))}</div></div>',
    ]
    if show_maas:
        plan_amounts = [Decimal(str(row.get('maas') or 0)) for row in data.get('maas_plani') or []]
        if len(set(plan_amounts)) > 1:
            avg_lbl = 'Plan Dönemi Ort.'
            avg_val = fmt_tl(sum(plan_amounts) / len(plan_amounts))
        else:
            avg_lbl = 'Sabit Aylık Net'
            fixed_salary = plan_amounts[0] if plan_amounts else data.get('net_maas') or 0
            avg_val = fmt_tl(fixed_salary)
        kpi_cards.append(
            f'<div class="kpi"><div class="kpi-lbl">{avg_lbl}</div>'
            f'<div class="kpi-val">{avg_val}</div></div>'
        )
        kpi_cards.append(
            f'<div class="kpi is-accent"><div class="kpi-lbl">Toplam Net Bedel</div>'
            f'<div class="kpi-val">{fmt_tl(data.get("toplam_sozlesme_bedeli") or 0)}</div></div>'
        )
    else:
        fee_labels = {'SAAT_BASI': 'Ders başı', 'DERS_BASI': 'Ders başı', 'AYLIK_PAKET': 'Aylık paket'}
        rate = data.get('ders_birim_ucret')
        kpi_cards.append(
            f'<div class="kpi"><div class="kpi-lbl">Ücret Tipi</div>'
            f'<div class="kpi-val" style="font-size:8.6pt;">{esc(fee_labels.get(data.get("ders_ucret_tipi"), "Ders başı"))}</div></div>'
        )
        kpi_cards.append(
            f'<div class="kpi is-accent"><div class="kpi-lbl">Birim Ücret</div>'
            f'<div class="kpi-val">{fmt_tl(rate, fixed=True) if rate else "Tanımlı değil"}</div></div>'
        )

    durum_pill = status_pill_html(
        str(data.get('durum_display') or data.get('durum') or '—'),
        _durum_tone(str(data.get('durum') or '')),
    )
    meta_items = [
        f'<span><strong>Durum:</strong> {durum_pill}</span>',
        f'<span><strong>Haftalık çalışma:</strong> {haftalik_gun} gün</span>',
    ]
    if sgk:
        meta_items.append(f'<span><strong>SGK:</strong> {sgk} SGK</span>')

    # Maaş planı tablosu
    maas_html = ''
    maas_list = data.get('maas_plani') or []
    if show_maas and maas_list:
        maas_rows = ''.join(
            f'<tr>'
            f'<td class="c m">{row.get("sira_no")}</td>'
            f'<td>{fmt_tarih(row.get("baslangic_tarihi"))}</td>'
            f'<td>{fmt_tarih(row.get("bitis_tarihi"))}</td>'
            f'<td class="c">{row.get("calisilan_gun", "—")}</td>'
            f'<td class="n">{fmt_tl(row.get("maas", 0))}</td>'
            f'<td class="m">{esc(row.get("aciklama") or "—")}</td>'
            f'</tr>'
            for row in maas_list
        )
        maas_html = f'''
        <section>
          <div class="sec-head">
            <h2>Aylık Maaş Planı</h2>
            <span>{len(maas_list)} dönem</span>
          </div>
          <table class="ledger">
            <thead><tr>
              <th class="c" style="width:28px;">#</th>
              <th>Başlangıç</th>
              <th>Bitiş</th>
              <th class="c" style="width:44px;">Gün</th>
              <th class="n">Net Maaş</th>
              <th>Açıklama</th>
            </tr></thead>
            <tbody>{maas_rows}</tbody>
            <tfoot><tr>
              <td colspan="4">Toplam net bedel</td>
              <td class="n">{fmt_tl(data.get("toplam_sozlesme_bedeli") or 0)}</td>
              <td></td>
            </tr></tfoot>
          </table>
        </section>'''

    # Ders ücreti
    ders_html = ''
    if tur_raw in ('DERS_UCRETLI', 'KARMA') or data.get('ders_ucreti_aktif') or data.get('ders_ucretleri'):
        fee_labels = {'SAAT_BASI': 'Ders başı', 'DERS_BASI': 'Ders başı', 'AYLIK_PAKET': 'Aylık paket'}
        rate = data.get('ders_birim_ucret')
        fee_items = [
            f'<tr><td><strong>Genel tarife</strong></td><td>{esc(fee_labels.get(data.get("ders_ucret_tipi"), "Ders başı"))}</td>'
            f'<td class="n">{fmt_tl(rate, fixed=True) if rate else "Tanımlı değil"}</td><td class="m">—</td></tr>'
        ]
        for fee in data.get('ders_ucretleri') or []:
            unit = fee.get('ucret_tipi_display') or fee_labels.get(fee.get('ucret_tipi'))
            rate_text = fmt_tl(fee.get('birim_ucret') or 0, fixed=True)
            fee_items.append(
                f'<tr><td><strong>{esc(fee.get("brans_ad") or "Genel tarife")}</strong></td>'
                f'<td>{esc(unit)}</td>'
                f'<td class="n">{rate_text}</td>'
                f'<td class="m">{esc(fee.get("notlar") or "—")}</td></tr>'
            )
        ders_html = f'''
        <section>
          <div class="sec-head"><h2>Ders Ücreti</h2></div>
          <table class="ledger">
            <thead><tr><th>Branş / Tarife</th><th>Ücret Tipi</th><th class="n">Birim Ücret</th><th>Açıklama</th></tr></thead>
            <tbody>{"".join(fee_items)}</tbody>
          </table>
        </section>'''

    # Çalışma düzeni — yatay 7 günlük kompakt şerit
    mesai_list = data.get('mesai_saatleri') or []
    duzen_meta_text = f'Haftalık çalışma: {haftalik_gun} gün'
    if sgk:
        duzen_meta_text += f' · {sgk} SGK'
    if show_mesai:
        if mesai_list:
            by_gun = {int(m.get('gun', 0)): m for m in mesai_list}
            day_cells = []
            for idx in range(1, 8):
                m = by_gun.get(idx)
                gun_kisa = GUN_KISA[idx - 1]
                if not m:
                    day_cells.append(
                        f'<div class="day-tile is-off"><span class="day-name">{gun_kisa}</span>'
                        f'<strong class="day-time">—</strong></div>'
                    )
                elif not m.get('aktif', True):
                    day_cells.append(
                        f'<div class="day-tile is-off"><span class="day-name">{gun_kisa}</span>'
                        f'<strong class="day-time">İzin</strong></div>'
                    )
                else:
                    start = m.get('baslangic') or ''
                    end = m.get('bitis') or ''
                    time_txt = f'{start}–{end}' if start and end else 'Tanımsız'
                    mola = int(m.get('mola_dakika') or 0)
                    mola_html = f'<span class="day-break">{mola} dk mola</span>' if mola > 0 else ''
                    day_cells.append(
                        f'<div class="day-tile"><span class="day-name">{gun_kisa}</span>'
                        f'<strong class="day-time">{esc(time_txt)}</strong>{mola_html}</div>'
                    )
            duzen_body = f'<div class="week-strip">{"".join(day_cells)}</div>'
        else:
            duzen_body = '<p class="empty">Tanımlı mesai yok.</p>'
    else:
        duzen_body = f'<p class="note-box">{esc(duzen_meta_text)}</p>'

    # Sözleşme maddeleri
    maddeler_html = ''
    maddeler = data.get('maddeler') or []
    if maddeler:
        items = ''.join(
            f'<li><span class="clause-no">{idx}</span><span>{esc(m.get("metin"))}</span></li>'
            for idx, m in enumerate(maddeler, start=1)
        )
        maddeler_html = (
            f'<section><div class="sec-head"><h2>Sözleşme Maddeleri</h2>'
            f'<span>{len(maddeler)} madde</span></div>'
            f'<ol class="clauses-ed">{items}</ol></section>'
        )

    notlar_html = ''
    if data.get('notlar'):
        notlar_html = (
            f'<section><div class="sec-head"><h2>Ek Notlar</h2></div>'
            f'<p class="note-box">{esc(data["notlar"])}</p></section>'
        )

    extra_css = f'''
      .week-strip {{
        display: grid;
        grid-template-columns: repeat(7, minmax(0, 1fr));
        gap: 5px;
      }}
      .day-tile {{
        border: 1px solid {BRAND_BORDER};
        background: {BRAND_SOFT};
        border-radius: 5px;
        padding: 4.5px 4px;
        text-align: center;
      }}
      .day-tile.is-off {{
        border-color: {LINE};
        background: {SURFACE};
      }}
      .day-name {{
        display: block;
        font-size: 6.2pt;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: {BRAND};
      }}
      .day-tile.is-off .day-name {{ color: {MUTED}; }}
      .day-time {{
        display: block;
        font-size: 6.9pt;
        font-weight: 700;
        color: {INK};
        font-variant-numeric: tabular-nums;
        margin-top: 1.5px;
        white-space: nowrap;
      }}
      .day-tile.is-off .day-time {{ color: {MUTED}; font-weight: 600; }}
      .day-break {{
        display: block;
        font-size: 5.8pt;
        color: {MUTED};
        margin-top: 1px;
      }}
      .clauses-ed {{
        list-style: none;
        margin: 0;
        padding: 0;
        display: flex;
        flex-direction: column;
        gap: 3px;
      }}
      .clauses-ed li {{
        display: grid;
        grid-template-columns: 16px 1fr;
        gap: 6px;
        align-items: start;
        font-size: 7.4pt;
        line-height: 1.3;
        color: {INK_2};
        break-inside: avoid;
      }}
      .clause-no {{
        width: 15px;
        height: 15px;
        border-radius: 999px;
        background: {BRAND_SOFT};
        border: 1px solid {BRAND_BORDER};
        color: {BRAND};
        font-size: 6.4pt;
        font-weight: 800;
        display: inline-grid;
        place-items: center;
        margin-top: 0.5px;
      }}
    '''

    return f'''<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<title>{esc(sozlesme_no)} — {esc(belge_basligi)}</title>
<style>{base_doc_css(orientation='portrait', margin='8.5mm 10mm 13mm 10mm')}{extra_css}</style>
</head>
<body data-pdf-ready="true">
<div class="doc">
  {letterhead}

  <section>
    <div class="sec-head"><h2>Taraflar</h2></div>
    <div class="party-grid">
      <div class="party-card">
        <div class="col-head">İşveren</div>
        <table class="kv-list">{isveren_rows}</table>
      </div>
      <div class="party-card is-secondary">
        <div class="col-head">Personel</div>
        <table class="kv-list">{personel_rows}</table>
      </div>
    </div>
  </section>

  <section>
    <div class="sec-head"><h2>Sözleşme Özeti</h2></div>
    <div class="kpis">{"".join(kpi_cards)}</div>
    <div class="meta-strip">{"".join(meta_items)}</div>
  </section>

  {maas_html}
  {ders_html}

  <section>
    <div class="sec-head">
      <h2>Çalışma Düzeni</h2>
      <span>{esc(duzen_meta_text)}</span>
    </div>
    {duzen_body}
  </section>

  {maddeler_html}
  {notlar_html}

  <div class="signs">
    <div class="sign">
      <strong>İşveren / Kurum Yetkilisi</strong>
      <span>Ad soyad · İmza · Kaşe</span>
    </div>
    <div class="sign">
      <strong>Personel</strong>
      <span>{esc(data.get('personel_ad'))}</span>
      <span>İmza</span>
    </div>
  </div>
</div>
</body>
</html>'''
