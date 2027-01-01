'use client';

import { Alert, Modal } from 'antd';
import React, { useState } from 'react';
import { Sparkles } from 'lucide-react';
import type { Hakedis } from '../../types';
import { AY_ADLARI } from '../../types';
import { fmtKurus, fmtPara } from '../bordro-utils';
import styles from '../bordro.module.css';

export default function EditSheet({
  h, busy, onClose, onSave, onDelete,
}: {
  h: Hakedis;
  busy: boolean;
  onClose: () => void;
  onSave: (data: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const [dersSaati, setDersSaati] = useState(String(h.toplam_ders_saati || ''));
  const [prim, setPrim] = useState(String(h.prim || ''));
  const [fazlaMesai, setFazlaMesai] = useState(String(h.fazla_mesai || ''));
  const [ekOdeme, setEkOdeme] = useState(String(h.ek_odeme || ''));
  const [kesintiler, setKesintiler] = useState(String(h.kesintiler || ''));

  function parseNonNegativeDecimal(value: string, fractionalDigits: number, integerDigits: number) {
    const normalized = value.trim().replace(',', '.');
    if (!normalized) return 0;
    const pattern = new RegExp(`^\\d{1,${integerDigits}}(?:\\.\\d{1,${fractionalDigits}})?$`);
    return pattern.test(normalized) ? Number(normalized) : NaN;
  }

  const values = {
    toplam_ders_saati: parseNonNegativeDecimal(dersSaati, 1, 6),
    prim: parseNonNegativeDecimal(prim, 2, 10),
    fazla_mesai: parseNonNegativeDecimal(fazlaMesai, 2, 10),
    ek_odeme: parseNonNegativeDecimal(ekOdeme, 2, 10),
    kesintiler: parseNonNegativeDecimal(kesintiler, 2, 10),
  };
  const valid = Object.values(values).every((v) => Number.isFinite(v) && v >= 0);
  const dersUcret = Math.round(h.ders_basi_ucret * values.toplam_ders_saati * 100) / 100;
  const ozel = h.ozel_ders_hakedis_toplam || 0;
  const net = h.sabit_maas + dersUcret + values.prim + values.fazla_mesai + values.ek_odeme + ozel - h.avans - values.kesintiler;
  const attended = h.yoklama_ders_saati || 0;
  const planned = h.planlanan_ders_saati || 0;

  return (
    <Modal
      open
      width={640}
      rootClassName={styles.bordroModal}
      title={<div>{h.personel_ad}<div className={styles.overlaySubtitle}>{AY_ADLARI[h.ay]} {h.yil} · {h.sozlesme_turu_display}</div></div>}
      closable={!busy}
      keyboard={!busy}
      maskClosable={false}
      onCancel={onClose}
      footer={
        <div className={styles.sheetFoot}>
          <button type="button" className={styles.linkDanger} disabled={busy} onClick={onDelete}>Bordroyu sil</button>
          <button type="button" className={styles.ghost} disabled={busy} onClick={onClose}>Vazgeç</button>
          <button type="button" className={styles.primary} disabled={busy || !valid} onClick={() => onSave(values)}>
            {busy ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      }
    >
      <div className={`${styles.netBanner} ${net < 0 ? styles.netBannerWarn : ''}`}>
        <span>Tahmini ödenecek net</span>
        <strong>{valid ? fmtKurus(net) : '—'}</strong>
      </div>
      {!valid && (
        <Alert
          type="error"
          showIcon
          message="Tüm alanlar 0 veya pozitif olmalıdır. Ders adedini en fazla bir, tutarları en fazla iki ondalık basamakla girin."
        />
      )}
      {valid && net < 0 && (
        <Alert
          type="warning"
          showIcon
          message="Net tutar negatif. Avans ve kesintiler düzeltilmeden bordro onaylanamaz."
        />
      )}
      <div className={styles.sheetBody}>
        <p className={styles.groupLabel}>Kazanç</p>
        <div className={styles.grid2}>
          <div className={styles.field}>
            <label>Aylık maaş</label>
            <div className={styles.readonly}>{fmtPara(h.sabit_maas)}</div>
          </div>
          <div className={styles.field}>
            <label>Özel ders</label>
            <div className={styles.readonly}>{ozel ? fmtPara(ozel) : '—'}</div>
          </div>
          <div className={styles.field}>
            <div className={styles.fieldLabelRow}>
              <label htmlFor="payroll-edit-dersSaati">Ders adedi</label>
              {attended > 0 && values.toplam_ders_saati !== attended ? (
                <button
                  type="button"
                  className={styles.suggestChip}
                  onClick={() => setDersSaati(String(attended))}
                >
                  <Sparkles size={12} aria-hidden /> Yoklama (ücretli): {attended} ders uygula
                </button>
              ) : h.sozlesme_turu === 'DERS_UCRETLI' && h.ders_basi_ucret > 0 && planned > 0 && values.toplam_ders_saati !== planned ? (
                <button
                  type="button"
                  className={styles.suggestChip}
                  onClick={() => setDersSaati(String(planned))}
                >
                  <Sparkles size={12} aria-hidden /> Program: {planned} ders uygula
                </button>
              ) : null}
            </div>
            <input id="payroll-edit-dersSaati" inputMode="decimal" value={dersSaati} onChange={(e) => setDersSaati(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label>Birim ders ücreti</label>
            <div className={styles.readonly}>{h.ders_basi_ucret > 0 ? fmtKurus(h.ders_basi_ucret) : '—'}</div>
          </div>
          <div className={styles.field}>
            <label>Ders ücreti</label>
            <div className={styles.readonly}>{Number.isFinite(dersUcret) ? fmtKurus(dersUcret) : '—'}</div>
          </div>
          <div className={styles.field}>
            <label htmlFor="payroll-edit-prim">Prim</label>
            <input id="payroll-edit-prim" inputMode="decimal" value={prim} onChange={(e) => setPrim(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor="payroll-edit-fazlaMesai">Fazla mesai</label>
            <input id="payroll-edit-fazlaMesai" inputMode="decimal" value={fazlaMesai} onChange={(e) => setFazlaMesai(e.target.value)} />
          </div>
          <div className={styles.field}>
            <label htmlFor="payroll-edit-ekOdeme">Ek ödeme</label>
            <input id="payroll-edit-ekOdeme" inputMode="decimal" value={ekOdeme} onChange={(e) => setEkOdeme(e.target.value)} />
          </div>
        </div>
        <p className={styles.groupLabel}>Düşülecek</p>
        <div className={styles.grid2}>
          <div className={styles.field}>
            <label>Avans mahsubu</label>
            <div className={styles.readonly}>{fmtPara(h.avans)}</div>
          </div>
          <div className={styles.field}>
            <label htmlFor="payroll-edit-kesintiler">Kesintiler</label>
            <input id="payroll-edit-kesintiler" inputMode="decimal" value={kesintiler} onChange={(e) => setKesintiler(e.target.value)} />
          </div>
        </div>
        <p className={styles.hint}>
          Ders ücreti, girilen ders adedi ile sözleşmedeki birim ücretin çarpımıdır. «Güncelle» çalıştırıldığında işlenen ve ücrete dahil (hakediş) işaretli mesai dışı yoklama dersleri otomatik yazılır.
        </p>
      </div>
    </Modal>
  );
}
