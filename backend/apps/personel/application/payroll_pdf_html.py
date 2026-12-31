"""Personel bordro & ödeme geçmişi PDF HTML şablonları (PdfExportService)."""
from __future__ import annotations

from decimal import Decimal
from typing import Any

from apps.personel.application.pdf_doc_theme import (
    BRAND,
    GOOD,
    base_doc_css,
    esc,
    fmt_tarih,
    fmt_tl,
    render_letterhead,
    status_pill_html,
)
from apps.personel.domain.sozlesme_models import HakedisDurumu

AY_ADLARI = [
    '', 'Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran',
    'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık',
]


def _ay_adi(ay: int) -> str:
    return AY_ADLARI[ay] if 1 <= ay <= 12 else str(ay)


def _eyebrow(kurum_ad: str, sube_ad: str = '') -> str:
    parts = ['3K Kampüs']
    for item in (kurum_ad, sube_ad):
        cleaned = (item or '').strip()
        if cleaned and cleaned.lower() not in {p.lower() for p in parts}:
            parts.append(cleaned)
    return ' · '.join(parts)


_TUR_KISA = {
    'TAM_ZAMANLI': 'Tam zamanlı',
    'KARMA': 'Karma',
    'DERS_UCRETLI': 'Ders ücretli',
}


def _odeme_grubu(hakedis) -> str:
    if hakedis.durum == HakedisDurumu.ODENDI:
        return 'odenen'
    if hakedis.durum == HakedisDurumu.IPTAL:
        return 'iptal'
    return 'odenmedi'


def _status_tone(hakedis) -> str:
    grup = _odeme_grubu(hakedis)
    if grup == 'odenen':
        return 'good'
    if grup == 'iptal':
        return 'danger'
    return 'warn'


def _odeme_durum_text(hakedis) -> str:
    if hakedis.durum == HakedisDurumu.ODENDI:
        return 'Ödendi'
    if hakedis.durum == HakedisDurumu.IPTAL:
        return 'İptal'
    return f'Ödenmedi ({hakedis.get_durum_display()})'


def _bordro_detail_body(hakedis, hesaplar: list[dict[str, Any]]) -> str:
    durum_tone = _status_tone(hakedis)
    odeme_yazi = _odeme_durum_text(hakedis)
    kurum_ad = hakedis.sozlesme.kurum.ad if hakedis.sozlesme.kurum else 'Kurum'
    brut = hakedis.brut_toplam
    kesinti_toplam = hakedis.avans + hakedis.kesintiler
    net = hakedis.net_hakedis

    unpaid_banner = ''
    if hakedis.durum not in (HakedisDurumu.ODENDI, HakedisDurumu.IPTAL):
        unpaid_banner = (
            '<div class="callout">Bu bordro henüz ödenmemiştir; ödeme durumu: '
            f'{esc(hakedis.get_durum_display())}.</div>'
        )

    kpis = f'''
    <section>
      <div class="kpis">
        <div class="kpi">
          <div class="kpi-lbl">Brüt Toplam</div>
          <div class="kpi-val">{fmt_tl(brut, fixed=True, suffix="TL")}</div>
        </div>
        <div class="kpi">
          <div class="kpi-lbl">Avans &amp; Kesinti</div>
          <div class="kpi-val">{fmt_tl(kesinti_toplam, fixed=True, suffix="TL")}</div>
        </div>
        <div class="kpi is-{'good' if durum_tone == 'good' else 'accent'}">
          <div class="kpi-lbl">Net Ödeme</div>
          <div class="kpi-val">{fmt_tl(net, fixed=True, suffix="TL")}</div>
        </div>
        <div class="kpi">
          <div class="kpi-lbl">Ödeme Durumu</div>
          <div class="kpi-val" style="font-size:8.6pt;padding-top:2px;">{status_pill_html(odeme_yazi, durum_tone)}</div>
          <div class="kpi-sub">{esc(fmt_tarih(hakedis.odeme_tarihi) if hakedis.odeme_tarihi else 'Ödeme tarihi yok')}</div>
        </div>
      </div>
      <div class="meta-strip">
        <span><strong>Kurum:</strong> {esc(kurum_ad)}</span>
        <span><strong>Personel:</strong> {esc(hakedis.sozlesme.personel.tam_ad)}</span>
        <span><strong>Sözleşme Türü:</strong> {esc(hakedis.sozlesme.get_sozlesme_turu_display())}</span>
        <span><strong>Dönem:</strong> {esc(_ay_adi(hakedis.ay))} {hakedis.yil}</span>
      </div>
    </section>'''

    rows: list[str] = [
        f'<tr><td>Aylık Sabit Maaş</td><td class="m">Sözleşme bedeli</td><td class="n">{fmt_tl(hakedis.sabit_maas, fixed=True, suffix="TL")}</td></tr>'
    ]
    if hakedis.toplam_ders_saati or hakedis.ders_basi_ucret or hakedis.ders_ucreti_toplam:
        hours = f'{Decimal(str(hakedis.toplam_ders_saati)).normalize():f}'.replace('.', ',')
        rows.append(
            f'<tr><td>Ders Ücreti</td>'
            f'<td class="m">{esc(hours)} saat × {fmt_tl(hakedis.ders_basi_ucret, fixed=True, suffix="TL")}</td>'
            f'<td class="n">{fmt_tl(hakedis.ders_ucreti_toplam, fixed=True, suffix="TL")}</td></tr>'
        )
    if hakedis.prim != 0:
        rows.append(f'<tr><td>Prim</td><td class="m">Ek kazanım</td><td class="n">{fmt_tl(hakedis.prim, fixed=True, suffix="TL")}</td></tr>')
    if hakedis.fazla_mesai != 0:
        rows.append(f'<tr><td>Fazla Mesai</td><td class="m">Ek çalışma</td><td class="n">{fmt_tl(hakedis.fazla_mesai, fixed=True, suffix="TL")}</td></tr>')
    if hakedis.ek_odeme != 0:
        rows.append(f'<tr><td>Ek Ödeme</td><td class="m">Diğer ödeme</td><td class="n">{fmt_tl(hakedis.ek_odeme, fixed=True, suffix="TL")}</td></tr>')
    if hakedis.ozel_ders_hakedis_toplam != 0:
        rows.append(
            f'<tr><td>Özel Ders Hakedişi</td><td class="m">Bordroya işlenen birebir dersler</td>'
            f'<td class="n">{fmt_tl(hakedis.ozel_ders_hakedis_toplam, fixed=True, suffix="TL")}</td></tr>'
        )

    for row in hakedis.birebir_hakedisler.filter(durum='BORDOYA_ISLENDI').select_related('ders'):
        unit = {'SAAT_BASI': ' / saat', 'DERS_BASI': ' / ders'}.get(row.hesap_detayi.get('ucret_tipi'), '')
        paid_minutes = row.hesap_detayi.get('ucretli_dakika', row.sure_dk)
        duration = f'{row.sure_dk} dk' if paid_minutes == row.sure_dk else f'{row.sure_dk} dk ({paid_minutes} dk ücretli)'
        desc = f'{row.tarih:%d.%m.%Y} · {row.ders.ad} · {duration} · {fmt_tl(row.birim_ucret, fixed=True, suffix="TL")}{unit}'
        rows.append(
            f'<tr><td style="padding-left:18px;color:#475569;">↳ {esc(desc)}</td>'
            f'<td class="m">Birebir ders</td>'
            f'<td class="n">{fmt_tl(row.tutar, fixed=True, suffix="TL")}</td></tr>'
        )

    rows.append(
        f'<tr style="background:#f8fafc;font-weight:700;">'
        f'<td colspan="2">Brüt Toplam</td>'
        f'<td class="n">{fmt_tl(brut, fixed=True, suffix="TL")}</td></tr>'
    )
    if hakedis.avans != 0:
        rows.append(
            f'<tr><td>(−) Avans Mahsubu</td><td class="m">Dönem içi avans</td>'
            f'<td class="n" style="color:#b91c1c;">−{fmt_tl(hakedis.avans, fixed=True, suffix="TL")}</td></tr>'
        )
    if hakedis.kesintiler != 0:
        rows.append(
            f'<tr><td>(−) Kesintiler</td><td class="m">Bordro kesintisi</td>'
            f'<td class="n" style="color:#b91c1c;">−{fmt_tl(hakedis.kesintiler, fixed=True, suffix="TL")}</td></tr>'
        )

    hesap_html = ''
    if hesaplar:
        h_rows = ''.join(
            f'<tr>'
            f'<td>{esc(r.get("hesap_ad"))}</td>'
            f'<td>{esc(r.get("hesap_turu_ad"))}</td>'
            f'<td>{esc(r.get("yontem_ad"))}</td>'
            f'<td class="n">{fmt_tl(r.get("tutar"), fixed=True, suffix="TL")}</td>'
            f'</tr>'
            for r in hesaplar
        )
        hesap_html = f'''
        <section>
          <div class="sec-head"><h2>Ödeme Hesapları</h2><span>{len(hesaplar)} kayıt</span></div>
          <table class="ledger">
            <thead><tr><th>Hesap</th><th>Tür</th><th>Yöntem</th><th class="n">Tutar</th></tr></thead>
            <tbody>{h_rows}</tbody>
          </table>
        </section>'''

    notlar_html = ''
    if hakedis.notlar:
        lines = '<br/>'.join(esc(line, fallback='') for line in hakedis.notlar.splitlines())
        notlar_html = f'<section><div class="sec-head"><h2>Notlar</h2></div><p class="note-box">{lines}</p></section>'

    return f'''
    {unpaid_banner}
    {kpis}
    <section>
      <div class="sec-head"><h2>Bordro Kalemleri</h2><span>{_ay_adi(hakedis.ay)} {hakedis.yil}</span></div>
      <table class="ledger">
        <thead><tr><th>Kalem</th><th>Açıklama</th><th class="n">Tutar</th></tr></thead>
        <tbody>{''.join(rows)}</tbody>
        <tfoot><tr>
          <td colspan="2" class="is-good">NET ÖDEME</td>
          <td class="n is-good" style="font-size:9pt;">{fmt_tl(net, fixed=True, suffix="TL")}</td>
        </tr></tfoot>
      </table>
    </section>
    {hesap_html}
    {notlar_html}
    <div class="signs">
      <div class="sign"><strong>İşveren / Kurum Yetkilisi</strong><span>Ad soyad · İmza · Kaşe</span></div>
      <div class="sign"><strong>Personel</strong><span>{esc(hakedis.sozlesme.personel.tam_ad)} · İmza</span></div>
    </div>'''


def build_bordro_tekil_html(hakedis, hesaplar: list[dict[str, Any]]) -> str:
    kurum = hakedis.sozlesme.kurum
    kurum_ad = kurum.ad if kurum else '3K Kampüs'
    ay_str = f'{_ay_adi(hakedis.ay)} {hakedis.yil}'
    letterhead = render_letterhead(
        eyebrow=_eyebrow(kurum_ad, hakedis.sozlesme.sube.ad if hakedis.sozlesme.sube else ''),
        title='Maaş Bordrosu',
        subtitle=f'{hakedis.sozlesme.personel.tam_ad} — {ay_str}',
        kurum_id=kurum.id if kurum else None,
        sube_id=hakedis.sozlesme.sube_id,
        primary_badge=('Dönem', ay_str),
        badge_lines=[
            ('Bordro No', f'#{hakedis.pk}'),
            ('Sözleşme', hakedis.sozlesme.sozlesme_no or '—'),
        ],
    )
    return f'''<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<title>Maaş Bordrosu — {esc(hakedis.sozlesme.personel.tam_ad)} ({esc(ay_str)})</title>
<style>{base_doc_css(orientation='portrait')}</style>
</head>
<body data-pdf-ready="true">
<div class="doc">
  {letterhead}
  {_bordro_detail_body(hakedis, hesaplar)}
</div>
</body>
</html>'''


def build_bordro_toplu_html(
    kurum,
    ay: int,
    yil: int,
    kayitlar: list[Any],
    odeme_hesaplari: dict[int, list[dict[str, Any]]],
    *,
    sube_ad: str = '',
) -> str:
    kurum_ad = kurum.ad if kurum else '3K Kampüs'
    ay_str = f'{_ay_adi(ay)} {yil}'
    odenen = [h for h in kayitlar if _odeme_grubu(h) == 'odenen']
    odenmedi = [h for h in kayitlar if _odeme_grubu(h) == 'odenmedi']
    iptal = [h for h in kayitlar if _odeme_grubu(h) == 'iptal']

    net_odenen = sum((Decimal(str(h.net_hakedis or 0)) for h in odenen), Decimal('0'))
    net_odenmedi = sum((Decimal(str(h.net_hakedis or 0)) for h in odenmedi), Decimal('0'))
    net_toplam = net_odenen + net_odenmedi

    headers = [
        'Personel', 'Tür', 'Maaş', 'Ders Saat', 'Ders Ücret',
        'Özel Ders', 'Prim', 'F.Mesai', 'Ek Ödeme', 'Avans', 'Kesinti',
        'Brüt', 'Net', 'Ödeme',
    ]
    thead = ''.join(
        f'<th class="{"n" if 2 <= idx <= 12 else "c" if idx == 13 else ""}">{label}</th>'
        for idx, label in enumerate(headers)
    )

    def render_group(baslik: str, rows: list[Any], grup: str) -> str:
        if not rows:
            return ''
        body_rows: list[str] = []
        toplam_brut = Decimal('0')
        toplam_net = Decimal('0')
        for h in rows:
            hesap_satirlari = odeme_hesaplari.get(h.pk, [])
            if h.durum == HakedisDurumu.ODENDI:
                odeme_label = f'Ödendi<br/>{h.odeme_tarihi.strftime("%d.%m.%Y")}' if h.odeme_tarihi else 'Ödendi'
                color = GOOD
            elif h.durum == HakedisDurumu.IPTAL:
                odeme_label = 'İptal'
                color = '#b91c1c'
            else:
                odeme_label = f'Ödenmedi<br/>({esc(h.get_durum_display())})'
                color = '#b45309'
            hesap_ek = ''
            if hesap_satirlari:
                hesap_ek = '<br/>' + '<br/>'.join(
                    esc(f"{r['hesap_ad']} {fmt_tl(r['tutar'], fixed=True, suffix='₺')}")
                    for r in hesap_satirlari
                )
            body_rows.append(
                f'<tr>'
                f'<td><strong>{esc(h.sozlesme.personel.tam_ad)}</strong></td>'
                f'<td class="m">{esc(_TUR_KISA.get(h.sozlesme.sozlesme_turu, h.sozlesme.get_sozlesme_turu_display()))}</td>'
                f'<td class="n">{fmt_tl(h.sabit_maas, fixed=True, suffix="")}</td>'
                f'<td class="n">{esc(str(float(h.toplam_ders_saati)))}</td>'
                f'<td class="n">{fmt_tl(h.ders_ucreti_toplam, fixed=True, suffix="")}</td>'
                f'<td class="n">{fmt_tl(h.ozel_ders_hakedis_toplam, fixed=True, suffix="") if h.ozel_ders_hakedis_toplam > 0 else "—"}</td>'
                f'<td class="n">{fmt_tl(h.prim, fixed=True, suffix="") if h.prim > 0 else "—"}</td>'
                f'<td class="n">{fmt_tl(h.fazla_mesai, fixed=True, suffix="") if h.fazla_mesai > 0 else "—"}</td>'
                f'<td class="n">{fmt_tl(h.ek_odeme, fixed=True, suffix="") if h.ek_odeme > 0 else "—"}</td>'
                f'<td class="n">{fmt_tl(h.avans, fixed=True, suffix="") if h.avans > 0 else "—"}</td>'
                f'<td class="n">{fmt_tl(h.kesintiler, fixed=True, suffix="") if h.kesintiler > 0 else "—"}</td>'
                f'<td class="n">{fmt_tl(h.brut_toplam, fixed=True, suffix="")}</td>'
                f'<td class="n" style="color:{BRAND};">{fmt_tl(h.net_hakedis, fixed=True, suffix="")}</td>'
                f'<td class="c" style="font-size:6.1pt;line-height:1.25;font-weight:700;color:{color};">{odeme_label}{hesap_ek}</td>'
                f'</tr>'
            )
            toplam_brut += Decimal(str(h.brut_toplam or 0))
            toplam_net += Decimal(str(h.net_hakedis or 0))

        foot_cls = {'odenen': 'is-good', 'odenmedi': 'is-warn', 'iptal': 'is-danger'}[grup]
        tfoot_cells = (
            f'<td class="{foot_cls}">TOPLAM ({len(rows)} kişi)</td>'
            + f'<td class="{foot_cls}"></td>' * 10
            + f'<td class="n {foot_cls}">{fmt_tl(toplam_brut, fixed=True, suffix="")}</td>'
            + f'<td class="n {foot_cls}">{fmt_tl(toplam_net, fixed=True, suffix="")}</td>'
            + f'<td class="{foot_cls}"></td>'
        )
        return f'''
        <section>
          <div class="sec-head"><h2>{esc(baslik)}</h2><span>{len(rows)} personel</span></div>
          <table class="ledger bordro-batch">
            <thead><tr>{thead}</tr></thead>
            <tbody>{''.join(body_rows)}</tbody>
            <tfoot><tr>{tfoot_cells}</tr></tfoot>
          </table>
        </section>'''

    letterhead = render_letterhead(
        eyebrow=_eyebrow(kurum_ad, sube_ad),
        title='Maaş Bordrosu Listesi',
        subtitle=f'{ay_str} · {len(kayitlar)} personel · {len(odenen)} ödendi · {len(odenmedi)} ödenmedi',
        kurum_id=kurum.id if kurum else None,
        primary_badge=('Dönem', ay_str),
        badge_lines=[('Toplam Kayıt', f'{len(kayitlar)} kişi')],
    )
    extra_css = '''
      table.bordro-batch { font-size: 6.5pt; }
      table.bordro-batch th { font-size: 5.9pt; padding: 3.5px 3px; white-space: normal; line-height: 1.15; }
      table.bordro-batch td { padding: 2.8px 3px; }
      table.bordro-batch tfoot td { padding: 3.5px 3px; }
    '''
    return f'''<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<title>Maaş Bordrosu Listesi — {esc(ay_str)}</title>
<style>{base_doc_css(orientation='landscape', margin='8mm 8mm 12mm 8mm')}{extra_css}</style>
</head>
<body data-pdf-ready="true">
<div class="doc">
  {letterhead}
  <section>
    <div class="kpis">
      <div class="kpi">
        <div class="kpi-lbl">Toplam Personel</div>
        <div class="kpi-val">{len(kayitlar)} kişi</div>
        <div class="kpi-sub">İptal: {len(iptal)}</div>
      </div>
      <div class="kpi is-good">
        <div class="kpi-lbl">Ödenen ({len(odenen)})</div>
        <div class="kpi-val">{fmt_tl(net_odenen, fixed=True, suffix="TL")}</div>
      </div>
      <div class="kpi is-warn">
        <div class="kpi-lbl">Ödenmeyen ({len(odenmedi)})</div>
        <div class="kpi-val">{fmt_tl(net_odenmedi, fixed=True, suffix="TL")}</div>
      </div>
      <div class="kpi is-accent">
        <div class="kpi-lbl">Toplam Net (Aktif)</div>
        <div class="kpi-val">{fmt_tl(net_toplam, fixed=True, suffix="TL")}</div>
      </div>
    </div>
  </section>
  {render_group(f'Ödenenler ({len(odenen)})', odenen, 'odenen')}
  {render_group(f'Ödenmeyenler ({len(odenmedi)})', odenmedi, 'odenmedi')}
  {render_group(f'İptal ({len(iptal)})', iptal, 'iptal')}
</div>
</body>
</html>'''


def build_odeme_gecmisi_html(
    personel,
    egitim_yili,
    hakedisler: list[Any],
    avanslar: list[Any],
    payments: dict[int, list[dict[str, Any]]],
    *,
    detailed: bool = False,
) -> str:
    kurum = personel.kurum
    kurum_ad = kurum.ad if kurum else '3K Kampüs'
    yil_text = f'{egitim_yili.baslangic_yil}–{egitim_yili.bitis_yil}' if egitim_yili else 'Tüm yıllar'
    title = 'Aylık Ödeme Dökümü' if detailed else 'Ödeme Geçmişi'

    odenen_net = sum(
        (Decimal(str(h.net_hakedis or 0)) for h in hakedisler if h.durum == HakedisDurumu.ODENDI),
        Decimal('0'),
    )
    bekleyen_net = sum(
        (Decimal(str(h.net_hakedis or 0)) for h in hakedisler if h.durum not in (HakedisDurumu.ODENDI, HakedisDurumu.IPTAL)),
        Decimal('0'),
    )
    avans_toplam = sum((Decimal(str(a.tutar or 0)) for a in avanslar), Decimal('0'))

    letterhead = render_letterhead(
        eyebrow=_eyebrow(kurum_ad, personel.sube.ad if personel.sube else ''),
        title=title,
        subtitle=f'{personel.tam_ad} · {yil_text} eğitim yılı',
        kurum_id=kurum.id if kurum else None,
        sube_id=personel.sube_id,
        primary_badge=('Eğitim Yılı', yil_text),
        badge_lines=[('Bordro / Avans', f'{len(hakedisler)} / {len(avanslar)}')],
    )

    if hakedisler:
        h_rows = ''.join(
            f'<tr>'
            f'<td><strong>{esc(_ay_adi(h.ay))} {h.yil}</strong></td>'
            f'<td class="n">{fmt_tl(h.brut_toplam, fixed=True, suffix="TL")}</td>'
            f'<td class="n">{fmt_tl(h.avans + h.kesintiler, fixed=True, suffix="TL")}</td>'
            f'<td class="n" style="color:{BRAND};">{fmt_tl(h.net_hakedis, fixed=True, suffix="TL")}</td>'
            f'<td class="c">{status_pill_html(h.get_durum_display(), _status_tone(h))}</td>'
            f'<td class="c">{esc(fmt_tarih(h.odeme_tarihi) if h.odeme_tarihi else "—")}</td>'
            f'</tr>'
            for h in hakedisler
        )
        bordro_block = f'''
        <table class="ledger">
          <thead><tr>
            <th>Dönem</th><th class="n">Brüt</th><th class="n">Kesintiler</th>
            <th class="n">Net Ödeme</th><th class="c">Durum</th><th class="c">Ödeme Tarihi</th>
          </tr></thead>
          <tbody>{h_rows}</tbody>
        </table>'''
    else:
        bordro_block = '<p class="empty">Bu eğitim yılında bordro kaydı yok.</p>'

    if avanslar:
        a_rows = ''.join(
            f'<tr>'
            f'<td>{esc(fmt_tarih(a.tarih))}</td>'
            f'<td>{esc(_ay_adi(a.mahsup_ay))} {a.mahsup_yil}</td>'
            f'<td class="m">{esc(a.aciklama or "—")}</td>'
            f'<td class="n">{fmt_tl(a.tutar, fixed=True, suffix="TL")}</td>'
            f'</tr>'
            for a in avanslar
        )
        avans_block = f'''
        <table class="ledger">
          <thead><tr><th>Tarih</th><th>Mahsup Dönemi</th><th>Açıklama</th><th class="n">Tutar</th></tr></thead>
          <tbody>{a_rows}</tbody>
          <tfoot><tr>
            <td colspan="3">Toplam Avans ({len(avanslar)} kayıt)</td>
            <td class="n">{fmt_tl(avans_toplam, fixed=True, suffix="TL")}</td>
          </tr></tfoot>
        </table>'''
    else:
        avans_block = '<p class="empty">Bu eğitim yılında avans kaydı yok.</p>'

    detail_pages = ''
    if detailed and hakedisler:
        parts = []
        for h in hakedisler:
            ay_str = f'{_ay_adi(h.ay)} {h.yil}'
            sub_head = render_letterhead(
                eyebrow=_eyebrow(kurum_ad, h.sozlesme.sube.ad if h.sozlesme.sube else ''),
                title=ay_str,
                subtitle=f'{personel.tam_ad} · {yil_text} eğitim yılı',
                kurum_id=kurum.id if kurum else None,
                sube_id=h.sozlesme.sube_id,
                primary_badge=('Bordro No', f'#{h.pk}'),
            )
            parts.append(f'<div class="page-break">{sub_head}{_bordro_detail_body(h, payments.get(h.pk, []))}</div>')
        detail_pages = ''.join(parts)

    return f'''<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="utf-8" />
<title>{esc(title)} — {esc(personel.tam_ad)}</title>
<style>{base_doc_css(orientation='portrait')}</style>
</head>
<body data-pdf-ready="true">
<div class="doc">
  {letterhead}
  <section>
    <div class="kpis">
      <div class="kpi">
        <div class="kpi-lbl">Bordro Sayısı</div>
        <div class="kpi-val">{len(hakedisler)} ay</div>
      </div>
      <div class="kpi is-good">
        <div class="kpi-lbl">Ödenen Net</div>
        <div class="kpi-val">{fmt_tl(odenen_net, fixed=True, suffix="TL")}</div>
      </div>
      <div class="kpi is-warn">
        <div class="kpi-lbl">Bekleyen Net</div>
        <div class="kpi-val">{fmt_tl(bekleyen_net, fixed=True, suffix="TL")}</div>
      </div>
      <div class="kpi is-accent">
        <div class="kpi-lbl">Toplam Avans</div>
        <div class="kpi-val">{fmt_tl(avans_toplam, fixed=True, suffix="TL")}</div>
      </div>
    </div>
  </section>
  <section>
    <div class="sec-head"><h2>Bordrolar</h2><span>{len(hakedisler)} dönem</span></div>
    {bordro_block}
  </section>
  <section>
    <div class="sec-head"><h2>Avans Kayıtları</h2><span>{len(avanslar)} kayıt</span></div>
    {avans_block}
  </section>
  {detail_pages}
</div>
</body>
</html>'''
