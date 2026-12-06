"""Personel sözleşme belgesi — sunucu tarafı HTML (Playwright).

Kompakt belge düzeni: kart/chip yerine ince satırlar ve tablolar.
"""
from __future__ import annotations

import html
from datetime import datetime
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from typing import Any

from apps.personel.application.contract_calc_service import format_calisma_suresi_ay, sozlesme_belge_basligi
from apps.finans.application.export.report_html_template import resolve_sube_banner_logo

INK = '#0f172a'
MUTED = '#64748b'
LINE = '#e2e8f0'
ACCENT = '#1e3a5f'
GUN_ADLARI = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar']


def _esc(value: Any) -> str:
    if value is None or value == '':
        return '—'
    return html.escape(str(value))


def _fmt_tl(amount: float | int, *, fixed: bool = False) -> str:
    try:
        value = Decimal(str(amount)).quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError, TypeError):
        value = Decimal('0')
    digits = 2 if fixed or value != value.to_integral_value() else 0
    text = f'{value:,.{digits}f}'.translate(str.maketrans(',.', '.,'))
    return f'{text} ₺'


def _fmt_gun(value) -> str:
    """5 → 5, 2.5 → 2,5."""
    if value in (None, ''):
        return '—'
    try:
        n = Decimal(str(value).replace(',', '.'))
    except Exception:
        return _esc(value)
    if n == n.to_integral_value():
        return str(int(n))
    return f'{n.quantize(Decimal("0.1"))}'.replace('.', ',')


def _fmt_tarih(value: str | None) -> str:
    if not value:
        return '—'
    try:
        return datetime.fromisoformat(value[:10]).strftime('%d.%m.%Y')
    except ValueError:
        return _esc(value)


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


def _kv_rows(rows: list[tuple[str, Any]]) -> str:
    return ''.join(
        f'<tr><th>{_esc(label)}</th><td>{value}</td></tr>'
        for label, value in rows
    )


def build_personel_sozlesme_html(data: dict) -> str:
    kurum = data.get('kurum') or {}
    kurum_ad = _esc(kurum.get('ad') or data.get('sube_ad') or 'Kurum')
    tur = _esc(data.get('sozlesme_turu_display') or data.get('sozlesme_turu'))
    belge_basligi = _esc(
        data.get('belge_basligi')
        or sozlesme_belge_basligi(
            gorev_snapshot=data.get('gorev_snapshot') or '',
            brans_snapshot=data.get('brans_snapshot') or '',
            rol_kodu=data.get('rol_kodu') or '',
            rol_ad=data.get('rol_ad') or '',
        )
    )
    logo = resolve_sube_banner_logo(
        data.get('sube_id'),
        login_logo_url=data.get('login_logo_url'),
    )
    logo_html = f'<img src="{logo}" alt="Logo" class="logo" />'

    maas_rows = ''
    for row in data.get('maas_plani') or []:
        maas_rows += (
            f'<tr>'
            f'<td>{row.get("sira_no")}</td>'
            f'<td>{_fmt_tarih(row.get("baslangic_tarihi"))}</td>'
            f'<td>{_fmt_tarih(row.get("bitis_tarihi"))}</td>'
            f'<td class="c">{row.get("calisilan_gun", "—")}</td>'
            f'<td class="n">{_fmt_tl(row.get("maas", 0))}</td>'
            f'<td class="m">{_esc(row.get("aciklama") or "—")}</td>'
            f'</tr>'
        )

    mesai_rows = ''
    for m in data.get('mesai_saatleri') or []:
        gun_idx = int(m.get('gun', 1)) - 1
        gun_ad = GUN_ADLARI[gun_idx] if 0 <= gun_idx < 7 else str(m.get('gun'))
        aktif = m.get('aktif', True)
        mesai_rows += (
            f'<tr>'
            f'<td>{_esc(gun_ad)}</td>'
            f'<td>{_esc((m.get("baslangic") or "Saat tanımlı değil") if aktif else "İzin")}</td>'
            f'<td>{_esc(m.get("bitis") if aktif else "—")}</td>'
            f'<td class="c">{m.get("mola_dakika", 0) if aktif else "—"}</td>'
            f'</tr>'
        )

    maddeler_html = ''
    if data.get('maddeler'):
        items = ''.join(f'<li>{_esc(m.get("metin"))}</li>' for m in data['maddeler'])
        maddeler_html = (
            f'<section><h2>Sözleşme Maddeleri</h2><ol class="clauses">{items}</ol></section>'
        )

    tur_raw = data.get('sozlesme_turu') or ''
    ders_html = ''
    if tur_raw in ('DERS_UCRETLI', 'KARMA') or data.get('ders_ucreti_aktif') or data.get('ders_ucretleri'):
        fee_labels = {'SAAT_BASI': 'Saat başı', 'DERS_BASI': 'Ders başı', 'AYLIK_PAKET': 'Aylık paket'}
        rate = data.get('ders_birim_ucret')
        fees = [
            ('Ücret tipi', _esc(fee_labels.get(data.get('ders_ucret_tipi')))),
            ('Birim ücret', _fmt_tl(rate, fixed=True) if rate else 'Tanımlı değil'),
        ]
        for fee in data.get('ders_ucretleri') or []:
            unit = fee.get('ucret_tipi_display') or fee_labels.get(fee.get('ucret_tipi'))
            rate_text = _fmt_tl(fee.get('birim_ucret') or 0, fixed=True)
            description = ' · '.join(_esc(value) for value in (unit, rate_text, fee.get('notlar')) if value)
            fees.append((fee.get('brans_ad') or 'Genel tarife', description))
        ders_html = f'''
        <section>
          <h2>Ders Ücreti</h2>
          <table class="kv">{_kv_rows(fees)}</table>
        </section>'''

    ders_ucretli = tur_raw == 'DERS_UCRETLI'
    sgk = _sgk_gun(data)
    show_maas = (not ders_ucretli) and tur_raw in ('TAM_ZAMANLI', 'KARMA')
    show_mesai = not ders_ucretli

    maas_html = ''
    if show_maas and (data.get('maas_plani') or []):
        maas_html = f'''
        <section>
          <h2>Aylık Maaş Planı</h2>
          <table class="grid">
            <thead><tr>
              <th>#</th><th>Başlangıç</th><th>Bitiş</th><th class="c">Gün</th>
              <th class="n">Net Maaş</th><th>Açıklama</th>
            </tr></thead>
            <tbody>{maas_rows}</tbody>
            <tfoot><tr>
              <td colspan="4">Toplam net bedel</td>
              <td class="n">{_fmt_tl(data.get("toplam_sozlesme_bedeli") or 0)}</td>
              <td></td>
            </tr></tfoot>
          </table>
        </section>'''

    sure = format_calisma_suresi_ay(
        (data.get('ozet') or {}).get('toplam_calisma_suresi_ay')
        or data.get('toplam_calisma_suresi_ay')
        or 0
    )

    notlar_html = ''
    if data.get('notlar'):
        notlar_html = (
            f'<section><h2>Ek Notlar</h2>'
            f'<p class="note">{_esc(data["notlar"])}</p></section>'
        )

    brans_gorev = ' · '.join(
        x for x in (data.get('brans_snapshot'), data.get('gorev_snapshot')) if x
    ) or '—'

    mesai_block = ''
    if show_mesai:
        mesai_block = (
            f'<table class="grid compact"><thead><tr>'
            f'<th>Gün</th><th>Başlangıç</th><th>Bitiş</th><th class="c">Mola (dk)</th>'
            f'</tr></thead><tbody>{mesai_rows}</tbody></table>'
            if mesai_rows
            else '<p class="empty">Tanımlı mesai yok.</p>'
        )

    haftalik_gun = _fmt_gun(data.get('haftalik_calisma_gun_sayisi'))
    fact_cells = [
        ('Çalışma tipi', tur),
        ('Durum', _esc(data.get('durum_display'))),
        ('Başlangıç', _fmt_tarih(data.get('baslangic_tarihi'))),
        ('Bitiş', _fmt_tarih(data.get('bitis_tarihi'))),
        ('Toplam süre', sure),
    ]
    if show_maas:
        plan_amounts = [Decimal(str(row.get('maas') or 0)) for row in data.get('maas_plani') or []]
        if len(set(plan_amounts)) > 1:
            fact_cells.append(('Plan dönemi ortalaması', _fmt_tl(sum(plan_amounts) / len(plan_amounts))))
        else:
            fixed_salary = plan_amounts[0] if plan_amounts else data.get('net_maas') or 0
            fact_cells.append(('Sabit aylık net ücret', _fmt_tl(fixed_salary)))
        fact_cells.append(('Toplam net bedel', _fmt_tl(data.get('toplam_sozlesme_bedeli') or 0)))
    if sgk:
        fact_cells.append(('Haftalık / SGK', f'{haftalik_gun} gün · {sgk} SGK'))
    else:
        fact_cells.append(('Haftalık', f'{haftalik_gun} gün'))

    facts_rows = ''
    for i in range(0, len(fact_cells), 2):
        pair = fact_cells[i:i + 2]
        cells = ''.join(f'<th>{label}</th><td>{value}</td>' for label, value in pair)
        if len(pair) == 1:
            cells += '<th></th><td></td>'
        facts_rows += f'<tr>{cells}</tr>'

    duzen_rows = [
        ('Haftalık çalışma', f'{haftalik_gun} gün'),
    ]
    if sgk:
        duzen_rows.append(('SGK gün', str(sgk)))
    if show_mesai:
        duzen_html = (
            f'<div class="work"><div><table class="kv">{_kv_rows(duzen_rows)}</table></div>'
            f'<div>{mesai_block}</div></div>'
        )
    else:
        duzen_html = f'<table class="kv">{_kv_rows(duzen_rows)}</table>'

    return f'''<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8"/>
<title>{_esc(data.get("sozlesme_no"))} — Personel Sözleşmesi</title>
<style>
  @page {{ size: A4; margin: 12mm 11mm; }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; padding: 0;
    font-family: "Helvetica Neue", Helvetica, Arial, "Segoe UI", sans-serif;
    color: {INK}; font-size: 9.5pt; line-height: 1.4;
    background: #fff;
  }}
  .sheet {{ max-width: 190mm; margin: 0 auto; }}

  /* Header — koyu banner (şube login logosu beyaz; açık zeminde kaybolmasın) */
  .top {{
    display: grid;
    grid-template-columns: auto 1fr auto;
    gap: 12px;
    align-items: center;
    padding: 14px 16px;
    margin-bottom: 14px;
    border-radius: 8px;
    background: linear-gradient(135deg, {ACCENT} 0%, #2563eb 100%);
    color: #fff;
  }}
  .logo {{ height: 44px; width: auto; max-width: 160px; object-fit: contain; }}
  .brand h1 {{
    margin: 0; font-size: 13pt; font-weight: 700; letter-spacing: -0.02em; color: #fff;
  }}
  .brand p {{
    margin: 2px 0 0; font-size: 8pt; color: rgba(255,255,255,.8);
  }}
  .doc-id {{
    text-align: right; font-size: 8pt; color: rgba(255,255,255,.8); line-height: 1.35;
  }}
  .doc-id strong {{
    display: block; color: #fff; font-size: 11pt; font-weight: 700;
    letter-spacing: 0.02em;
  }}

  .title-block {{
    text-align: center; margin: 0 0 14px;
  }}
  .title-block h2 {{
    margin: 0; font-size: 12.5pt; font-weight: 800;
    letter-spacing: 0.06em; text-transform: uppercase; color: {ACCENT};
  }}
  .title-block .meta {{
    margin-top: 4px; font-size: 8pt; color: {MUTED};
  }}

  /* Sections */
  section {{ margin: 0 0 12px; }}
  h2 {{
    margin: 0 0 6px; padding: 0 0 3px;
    font-size: 8.5pt; font-weight: 700; text-transform: uppercase;
    letter-spacing: 0.08em; color: {ACCENT};
    border-bottom: 1px solid {LINE};
  }}

  /* Two-column parties */
  .cols {{
    display: grid; grid-template-columns: 1fr 1fr; gap: 14px;
  }}
  .col-head {{
    font-size: 8pt; font-weight: 700; color: {MUTED};
    text-transform: uppercase; letter-spacing: 0.06em;
    margin-bottom: 4px;
  }}

  /* Compact key-value table (no card chrome) */
  table.kv {{
    width: 100%; border-collapse: collapse; font-size: 9pt;
  }}
  table.kv th {{
    width: 38%; text-align: left; font-weight: 500; color: {MUTED};
    padding: 2.5px 8px 2.5px 0; vertical-align: top;
  }}
  table.kv td {{
    text-align: left; font-weight: 600; color: {INK};
    padding: 2.5px 0; vertical-align: top;
  }}

  /* Summary strip — one row of facts, not chips */
  .facts {{
    width: 100%; border-collapse: collapse;
    border: 1px solid {LINE}; border-radius: 0;
    font-size: 8.5pt; margin-top: 2px;
  }}
  .facts th, .facts td {{
    border: 1px solid {LINE}; padding: 5px 7px; text-align: left;
  }}
  .facts th {{
    background: #f8fafc; font-weight: 500; color: {MUTED};
    font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.04em;
    width: 22%;
  }}
  .facts td {{ font-weight: 650; color: {INK}; }}

  /* Data grids */
  table.grid {{
    width: 100%; border-collapse: collapse; font-size: 8.5pt;
  }}
  table.grid.compact {{ font-size: 8pt; }}
  table.grid th {{
    background: {ACCENT}; color: #fff;
    padding: 5px 7px; text-align: left; font-weight: 600;
    font-size: 7.5pt; text-transform: uppercase; letter-spacing: 0.04em;
  }}
  table.grid td {{
    padding: 4.5px 7px; border-bottom: 1px solid {LINE};
  }}
  table.grid tbody tr:nth-child(even) td {{ background: #fafbfc; }}
  table.grid .n {{ text-align: right; font-variant-numeric: tabular-nums; font-weight: 650; }}
  table.grid .c {{ text-align: center; }}
  table.grid .m {{ color: {MUTED}; }}
  table.grid tfoot td {{
    background: #f1f5f9; font-weight: 700; border-top: 1.5px solid {ACCENT};
    padding: 6px 7px;
  }}

  ol.clauses {{
    margin: 0; padding-left: 16px;
  }}
  ol.clauses li {{
    margin: 0 0 5px; font-size: 9pt; color: #334155;
  }}
  .note {{
    margin: 0; font-size: 9pt; color: #57534e;
    padding: 6px 0; border-top: 1px dashed {LINE};
  }}
  .empty {{ margin: 0; color: {MUTED}; font-size: 8.5pt; }}

  .work {{
    display: grid; grid-template-columns: 0.9fr 1.4fr; gap: 14px; align-items: start;
  }}

  /* Signatures */
  .signs {{
    display: grid; grid-template-columns: 1fr 1fr; gap: 36px;
    margin-top: 28px; page-break-inside: avoid;
  }}
  .sign {{
    border-top: 1.5px solid {ACCENT}; padding-top: 8px; min-height: 56px;
  }}
  .sign strong {{ display: block; font-size: 9pt; color: {ACCENT}; }}
  .sign span {{ display: block; font-size: 8pt; color: {MUTED}; margin-top: 3px; }}

  .footer {{
    margin-top: 18px; padding-top: 8px; border-top: 1px solid {LINE};
    display: flex; justify-content: space-between; gap: 12px;
    font-size: 7.5pt; color: {MUTED};
  }}
  .footer .brand {{ color: {ACCENT}; font-weight: 600; }}
</style>
</head>
<body data-pdf-ready="true">
<div class="sheet">
  <header class="top">
    {logo_html}
    <div class="brand">
      <h1>{kurum_ad}</h1>
    </div>
    <div class="doc-id">
      <strong>{_esc(data.get("sozlesme_no"))}</strong>
      Doğrulama: {_esc(data.get("dogrulama_kodu"))}
    </div>
  </header>

  <div class="title-block">
    <h2>{belge_basligi}</h2>
    <div class="meta">
      Düzenleme: {_fmt_tarih(data.get("duzenlenme_tarihi") or data.get("baslangic_tarihi"))}
      · Eğitim yılı: {_esc(data.get("egitim_yili_display"))}
    </div>
  </div>

  <section>
    <h2>Taraflar</h2>
    <div class="cols">
      <div>
        <div class="col-head">İşveren</div>
        <table class="kv">
          {_kv_rows([
              ('Kurum', kurum_ad),
              ('Şube', _esc(data.get('sube_ad'))),
              ('Adres', _esc(kurum.get('adres'))),
              ('Telefon', _esc(kurum.get('telefon_sabit'))),
          ])}
        </table>
      </div>
      <div>
        <div class="col-head">Personel</div>
        <table class="kv">
          {_kv_rows([
              ('Ad soyad', _esc(data.get('personel_ad'))),
              ('TC kimlik no', _esc(data.get('personel_tc'))),
              ('Personel no', _esc(data.get('personel_no_snapshot'))),
              ('Branş / görev', _esc(brans_gorev)),
              ('Departman', _esc(data.get('departman_snapshot'))),
          ])}
        </table>
      </div>
    </div>
  </section>

  <section>
    <h2>Sözleşme Özeti</h2>
    <table class="facts">
      {facts_rows}
    </table>
  </section>

  {maas_html}
  {ders_html}

  <section>
    <h2>Çalışma Düzeni</h2>
    {duzen_html}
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
      <span>{_esc(data.get('personel_ad'))}</span>
      <span>İmza</span>
    </div>
  </div>

  <div class="footer">
    <span>{_esc(data.get('sozlesme_no'))} · {_esc(data.get('personel_ad'))} · Doğrulama: {_esc(data.get('dogrulama_kodu'))}</span>
    <span class="brand">3K Kampüs · {belge_basligi}</span>
  </div>
</div>
</body>
</html>'''
