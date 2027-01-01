'use client';

import React from 'react';
import Link from 'next/link';
import { AlertOctagon, AlertTriangle, ExternalLink, Info, PanelRightOpen } from 'lucide-react';
import type { BordroSatirBulgusu, Hakedis } from '../../types';
import { AY_ADLARI, odemeHesapMetni } from '../../types';
import { odemeGecmisiHref } from '../../lib/bordro-navigation';
import { fmtKurus } from '../bordro-utils';
import { fmtTarihKisa, odemeDurumu } from '../lib/bordro-view';
import BordroGecmisPanel from './BordroGecmisPanel';
import s from '../maas-bordrosu.module.css';

const SEV_ICON = {
  hata: <AlertOctagon size={13} aria-hidden />,
  uyari: <AlertTriangle size={13} aria-hidden />,
  bilgi: <Info size={13} aria-hidden />,
};

interface Line { label: string; source: string; value: number; sign: '+' | '−' }

/** Satırın hesap dökümü: her kalemin tutarı ve kaynağı, bulgular, ödeme ve işlem geçmişi. */
export default function BordroSatirDetay({
  h,
  bulgular,
  returnYil,
  returnAy,
  onOpenDrawer,
}: {
  h: Hakedis;
  bulgular: BordroSatirBulgusu[];
  returnYil: number;
  returnAy: number;
  onOpenDrawer: () => void;
}) {
  const ozelAdet = h.ozel_ders_adet || 0;
  const yoklama = h.yoklama_ders_saati || 0;
  const gelecek = h.gelecek_avans_toplam || 0;
  const earnings: Line[] = [
    {
      label: 'Sabit maaş',
      source: h.sabit_maas > 0
        ? `Sözleşme maaş planı · ${AY_ADLARI[h.ay]}`
        : h.sozlesme_turu === 'DERS_UCRETLI'
          ? 'Ders ücretli çalışma modeli (sabit maaş yok)'
          : 'Sözleşmede bu ay için maaş planı tutarı yok',
      value: h.sabit_maas,
      sign: '+',
    },
  ];
  if (h.ders_basi_ucret > 0 || h.ders_ucreti_toplam > 0) {
    earnings.push({
      label: `Ders ücreti · ${h.toplam_ders_saati.toLocaleString('tr-TR')} × ${fmtKurus(h.ders_basi_ucret)}`,
      source: yoklama !== h.toplam_ders_saati
        ? `Elle girildi · yoklamada ${yoklama.toLocaleString('tr-TR')} ücretli ders`
        : h.sozlesme_turu === 'DERS_UCRETLI'
          ? `Yoklamadaki ${yoklama.toLocaleString('tr-TR')} ücretli ders`
          : `Yoklamadaki mesai dışı ${yoklama.toLocaleString('tr-TR')} ücretli ders`,
      value: h.ders_ucreti_toplam,
      sign: '+',
    });
  }
  if ((h.ozel_ders_hakedis_toplam || 0) > 0) {
    earnings.push({
      label: ozelAdet > 0
        ? `Özel ders · ${ozelAdet} ders${h.ozel_ders_birim_ucret ? ` × ${fmtKurus(h.ozel_ders_birim_ucret)}` : ''}`
        : 'Özel ders',
      source: 'Hakediş takibinden aktarılan onaylı dersler',
      value: h.ozel_ders_hakedis_toplam || 0,
      sign: '+',
    });
  }
  if (h.prim > 0) earnings.push({ label: 'Prim', source: 'Elle girildi', value: h.prim, sign: '+' });
  if (h.fazla_mesai > 0) earnings.push({ label: 'Fazla mesai', source: 'Elle girildi', value: h.fazla_mesai, sign: '+' });
  if (h.ek_odeme > 0) earnings.push({ label: 'Ek ödeme', source: 'Elle girildi', value: h.ek_odeme, sign: '+' });
  const deductions: Line[] = [];
  if (h.avans > 0) deductions.push({ label: 'Avans mahsubu', source: 'Bu aya mahsup edilen avans kayıtları', value: h.avans, sign: '−' });
  if (h.kesintiler > 0) deductions.push({ label: 'Kesinti', source: 'Elle girildi', value: h.kesintiler, sign: '−' });

  const pending = h.bekleyen_ozel_ders;
  const pendingCount = (pending?.onayli_adet || 0) + (pending?.taslak_adet || 0) + (pending?.inceleme_adet || 0);
  const od = odemeDurumu(h);

  return (
    <div className={s.detail}>
      <div className={s.detailCalc}>
        <h4 className={s.detailTitle}>Hesap dökümü</h4>
        <dl className={s.calcList}>
          {earnings.map((l) => (
            <div key={l.label} className={s.calcRow}>
              <dt><span>{l.label}</span><small>{l.source}</small></dt>
              <dd>{fmtKurus(l.value)}</dd>
            </div>
          ))}
          <div className={`${s.calcRow} ${s.calcSubtotal}`}>
            <dt><span>Toplam hakediş</span></dt>
            <dd>{fmtKurus(h.brut_toplam)}</dd>
          </div>
          {deductions.map((l) => (
            <div key={l.label} className={`${s.calcRow} ${s.calcMinus}`}>
              <dt><span>{l.label}</span><small>{l.source}</small></dt>
              <dd>−{fmtKurus(l.value)}</dd>
            </div>
          ))}
          <div className={`${s.calcRow} ${s.calcTotal}`} data-negative={h.net_hakedis < 0}>
            <dt><span>Net ödenecek</span></dt>
            <dd>{fmtKurus(h.net_hakedis)}</dd>
          </div>
        </dl>
        {(gelecek > 0 || pendingCount > 0) && (
          <ul className={s.calcNotes}>
            {gelecek > 0 && (
              <li>Gelecek aylarda kesilecek avans: <b>{fmtKurus(gelecek)}</b> (bu aya dahil değil)</li>
            )}
            {pendingCount > 0 && (
              <li>
                Bordroya girmemiş {pendingCount} özel ders
                {pending && pending.onayli_tutar > 0 ? ` (onaylı ${fmtKurus(pending.onayli_tutar)})` : ''} —
                {' '}<Link href={`/akademik-planlama/ozel-ders-yonetimi/hakedis-takibi?yil=${h.yil}&ay=${h.ay}&ogretmen_id=${h.personel_id}`}>Hakediş takibi</Link>
              </li>
            )}
          </ul>
        )}
      </div>

      <div className={s.detailSide}>
        {bulgular.length > 0 && (
          <div className={s.detailFindings}>
            <h4 className={s.detailTitle}>Kontrol bulguları</h4>
            <ul>
              {bulgular.map((b) => (
                <li key={`${b.kod}-${b.detay}`} data-sev={b.seviye}>
                  {SEV_ICON[b.seviye]}
                  <span><b>{b.baslik}</b>{b.detay ? ` — ${b.detay}` : ''}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className={s.detailPay}>
          <h4 className={s.detailTitle}>Ödeme</h4>
          {od === 'ODENDI' ? (
            <p>
              <b>{fmtTarihKisa(h.odeme_tarihi)}</b> tarihinde ödendi.
              <span className={s.preLine}>{odemeHesapMetni(h.odeme_hesaplari, h.durum)}</span>
              {h.finans_gider_id ? (
                <Link href="/finans/gider-v2" className={s.inlineLink}>Gider #{h.finans_gider_id} <ExternalLink size={11} aria-hidden /></Link>
              ) : (
                <span className={s.warnText}>Finans (kasa/banka) kaydı yok.</span>
              )}
            </p>
          ) : od === 'IPTAL' ? (
            <p className={s.mutedText}>İptal edilmiş bordro — ödeme yapılmaz.</p>
          ) : od === 'ODEME_YOK' ? (
            <p className={s.mutedText}>Net tutar 0 ₺ — ödeme gerekmiyor.</p>
          ) : (
            <p>
              Kalan <b>{fmtKurus(h.kalan_tutar ?? h.net_hakedis)}</b>.{' '}
              {h.durum === 'HESAPLANDI' ? 'Ödeme için önce onaylanmalı.' : 'Ödeme kaydedilebilir.'}
              {h.eksik_iban && <span className={s.warnText}> IBAN tanımlı değil.</span>}
            </p>
          )}
          {(h.devreden_tutar || 0) > 0 && (
            <p className={s.warnText}>
              Önceki dönemlerden ödenmemiş {h.devreden_adet} bordro: <b>{fmtKurus(h.devreden_tutar || 0)}</b>
            </p>
          )}
        </div>

        <BordroGecmisPanel hakedisId={h.id} refreshKey={h.updated_at} limit={4} compact />

        <div className={s.detailLinks}>
          <button type="button" className={s.btnSoft} onClick={onOpenDrawer}>
            <PanelRightOpen size={14} aria-hidden /> Tüm ayrıntılar
          </button>
          <Link href={`/admin/personel/sozlesmeler/${h.sozlesme_id}`} className={s.linkBtn}>Sözleşme</Link>
          <Link href={odemeGecmisiHref(h.personel_id, 'puantaj', returnYil, returnAy)} className={s.linkBtn}>Ödeme geçmişi</Link>
        </div>
      </div>
    </div>
  );
}
