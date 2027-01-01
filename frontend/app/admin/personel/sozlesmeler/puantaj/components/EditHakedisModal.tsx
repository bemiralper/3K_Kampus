'use client';

import { Alert, Modal } from 'antd';
import React, { useState } from 'react';
import { Calculator, Lock, Sparkles, Trash2 } from 'lucide-react';
import UnsavedChangesModal from '@/components/UnsavedChangesModal';
import { useUnsavedChangesGuard } from '@/lib/hooks/useUnsavedChangesGuard';
import type { Hakedis } from '../../types';
import { AY_ADLARI } from '../../types';
import { fmtKurus, fmtPara } from '../bordro-utils';
import styles from '../bordro.module.css';

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '—';
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase('tr-TR');
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase('tr-TR');
}

export default function EditSheet({
  h, busy, onClose, onSave, onDelete,
}: {
  h: Hakedis;
  busy: boolean;
  onClose: () => void;
  onSave: (data: Record<string, unknown>) => void;
  onDelete: () => void;
}) {
  const [dersSaati, setDersSaati] = useState(h.toplam_ders_saati ? String(h.toplam_ders_saati) : '');
  const [prim, setPrim] = useState(h.prim ? String(h.prim) : '');
  const [fazlaMesai, setFazlaMesai] = useState(h.fazla_mesai ? String(h.fazla_mesai) : '');
  const [ekOdeme, setEkOdeme] = useState(h.ek_odeme ? String(h.ek_odeme) : '');
  const [kesintiler, setKesintiler] = useState(h.kesintiler ? String(h.kesintiler) : '');
  const [neden, setNeden] = useState('');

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
  const dersUcret = Number.isFinite(values.toplam_ders_saati)
    ? Math.round(h.ders_basi_ucret * values.toplam_ders_saati * 100) / 100
    : 0;
  const ozel = h.ozel_ders_hakedis_toplam || 0;
  const ozelAdet = h.ozel_ders_adet || 0;
  const ozelBirim = h.ozel_ders_birim_ucret || null;
  const brut = h.sabit_maas + dersUcret + (Number.isFinite(values.prim) ? values.prim : 0)
    + (Number.isFinite(values.fazla_mesai) ? values.fazla_mesai : 0)
    + (Number.isFinite(values.ek_odeme) ? values.ek_odeme : 0) + ozel;
  const totalDed = h.avans + (Number.isFinite(values.kesintiler) ? values.kesintiler : 0);
  const net = brut - totalDed;
  const attended = h.yoklama_ders_saati || 0;
  const planned = h.planlanan_ders_saati || 0;
  // Yoklaması işlenmiş öğretmende ders adedi yoklamadan gelir; elle değer onayda reddedilir.
  const lessonLocked = h.ders_basi_ucret > 0 && (attended > 0 || Boolean(h.yoklama_isaretli));
  const initial = {
    toplam_ders_saati: h.toplam_ders_saati || 0,
    prim: h.prim || 0,
    fazla_mesai: h.fazla_mesai || 0,
    ek_odeme: h.ek_odeme || 0,
    kesintiler: h.kesintiler || 0,
  };
  const changedKeys = (Object.keys(values) as (keyof typeof values)[]).filter(
    (k) => !Number.isFinite(values[k]) || Math.abs(values[k] - initial[k]) > 0.0001,
  );
  const dirty = changedKeys.length > 0 || neden.trim().length > 0;
  const { leaveDialogProps, requestNavigation } = useUnsavedChangesGuard({
    isDirty: dirty && !busy,
    title: 'Kaydedilmemiş düzeltme',
    message: 'Bordroda kaydedilmemiş değişiklikler var. Çıkarsanız girdiğiniz tutarlar kaybolur.',
  });
  const requestClose = () => requestNavigation(onClose);
  const save = () => {
    const payload: Record<string, unknown> = {};
    changedKeys.forEach((k) => {
      if (k === 'toplam_ders_saati' && lessonLocked) return;
      payload[k] = values[k];
    });
    if (neden.trim()) payload.duzeltme_nedeni = neden.trim();
    // Başarılı kayıtta üst bileşen pencereyi kapatır; hata olursa koruma açık kalır.
    onSave(payload);
  };

  return (
    <Modal
      open
      width="min(580px, calc(100vw - 24px))"
      centered
      rootClassName={styles.bordroModal}
      title={
        <div className={styles.editModalHead}>
          <span className={styles.drawerAvatar} aria-hidden>{getInitials(h.personel_ad)}</span>
          <div className={styles.drawerHeadInfo}>
            <div className={styles.drawerTitleMain}>
              <strong>{h.personel_ad}</strong>
              <span className={styles.typeBadge}>Düzenle</span>
            </div>
            <div className={styles.overlaySubtitle}>
              {AY_ADLARI[h.ay]} {h.yil} · {h.sozlesme_turu_display}
              {h.ders_basi_ucret > 0 ? ` · ${fmtPara(h.ders_basi_ucret)}/ders` : ''}
            </div>
          </div>
        </div>
      }
      closable={!busy}
      keyboard={!busy}
      maskClosable={false}
      onCancel={() => { if (!busy) requestClose(); }}
      footer={
        <div className={styles.editModalFoot}>
          <button type="button" className={styles.editDeleteBtn} disabled={busy} onClick={onDelete}>
            <Trash2 size={14} aria-hidden /> Bordroyu sil
          </button>
          <div className={styles.editFootRight}>
            <button type="button" className={styles.ghost} disabled={busy} onClick={requestClose}>Vazgeç</button>
            <button type="button" className={styles.primary} disabled={busy || !valid || changedKeys.length === 0} onClick={save}>
              {busy ? 'Kaydediliyor…' : 'Kaydet'}
            </button>
          </div>
        </div>
      }
    >
      <div className={styles.editBody}>
        {/* Canlı Net Özeti */}
        <div className={`${styles.editHero} ${valid && net < 0 ? styles.editHeroWarn : ''}`}>
          <div className={styles.editHeroTop}>
            <span>Tahmini ödenecek net</span>
            <strong>{valid ? fmtKurus(net) : '—'}</strong>
          </div>
          {valid && (
            <div className={styles.editHeroFormula}>
              Brüt {fmtKurus(brut)} − Kesinti {fmtKurus(totalDed)} = <b>{fmtKurus(net)}</b>
            </div>
          )}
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

        {/* Salt Okunur Otomatik Kalemler */}
        <section className={styles.editReadonlyGrid} aria-label="Sözleşmeden ve bağlı kayıtlardan gelen tutarlar">
          <div className={styles.editStatTile}>
            <span>Sabit maaş</span>
            <b>{fmtPara(h.sabit_maas)}</b>
          </div>
          <div className={styles.editStatTile}>
            <span>Özel ders</span>
            <b>{ozel > 0 ? fmtPara(ozel) : '—'}</b>
            {ozelAdet > 0 && (
              <small>
                {ozelBirim ? `${ozelAdet} ders × ${fmtPara(ozelBirim)}` : `${ozelAdet} ders aktarıldı`}
              </small>
            )}
          </div>
          <div className={styles.editStatTile}>
            <span>Avans mahsubu</span>
            <b className={h.avans > 0 ? styles.neg : undefined}>
              {h.avans > 0 ? `−${fmtPara(h.avans)}` : '—'}
            </b>
            <small>Avanslar menüsünden yönetilir</small>
          </div>
        </section>

        {/* Sınıf / Ek Ders Hesaplayıcı */}
        <section className={styles.editSectionCard}>
          <div className={styles.editSectionHead}>
            <span className={styles.editSectionTitle}>
              <Calculator size={14} aria-hidden /> Sınıf / Ek Ders Hesabı
            </span>
            {lessonLocked ? (
              <span className={styles.suggestChip} title="Ders adedi yoklamadan otomatik gelir">
                <Lock size={12} aria-hidden /> Yoklamadan: {attended} ders
              </span>
            ) : attended > 0 && values.toplam_ders_saati !== attended ? (
              <button
                type="button"
                className={styles.suggestChip}
                onClick={() => setDersSaati(String(attended))}
              >
                <Sparkles size={12} aria-hidden /> Yoklama: {attended} ders uygula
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

          <div className={styles.editFormulaRow}>
            <div className={styles.editFormulaField}>
              <label htmlFor="payroll-edit-dersSaati">Ders adedi</label>
              <input
                id="payroll-edit-dersSaati"
                inputMode="decimal"
                placeholder="0"
                value={dersSaati}
                disabled={lessonLocked}
                aria-describedby={lessonLocked ? 'payroll-edit-dersSaati-hint' : undefined}
                onChange={(e) => setDersSaati(e.target.value)}
              />
            </div>
            <span className={styles.editOp} aria-hidden>×</span>
            <div className={styles.editFormulaStatic}>
              <span>Birim ücret</span>
              <b>{h.ders_basi_ucret > 0 ? fmtKurus(h.ders_basi_ucret) : '₺0,00'}</b>
            </div>
            <span className={styles.editOp} aria-hidden>=</span>
            <div className={styles.editFormulaResult}>
              <span>Ders tutarı</span>
              <strong>{Number.isFinite(dersUcret) ? fmtKurus(dersUcret) : '—'}</strong>
            </div>
          </div>
        </section>

        {/* Ek Ödemeler & Kesinti */}
        <section className={styles.editSectionCard}>
          <div className={styles.editSectionTitle}>Ek Ödemeler ve Diğer Kesintiler</div>
          <div className={styles.editInputsGrid}>
            <div className={styles.editMoneyField}>
              <label htmlFor="payroll-edit-prim">Prim</label>
              <div className={styles.editMoneyBox}>
                <span>₺</span>
                <input id="payroll-edit-prim" inputMode="decimal" placeholder="0,00" value={prim} onChange={(e) => setPrim(e.target.value)} />
              </div>
            </div>
            <div className={styles.editMoneyField}>
              <label htmlFor="payroll-edit-fazlaMesai">Fazla mesai</label>
              <div className={styles.editMoneyBox}>
                <span>₺</span>
                <input id="payroll-edit-fazlaMesai" inputMode="decimal" placeholder="0,00" value={fazlaMesai} onChange={(e) => setFazlaMesai(e.target.value)} />
              </div>
            </div>
            <div className={styles.editMoneyField}>
              <label htmlFor="payroll-edit-ekOdeme">Ek ödeme</label>
              <div className={styles.editMoneyBox}>
                <span>₺</span>
                <input id="payroll-edit-ekOdeme" inputMode="decimal" placeholder="0,00" value={ekOdeme} onChange={(e) => setEkOdeme(e.target.value)} />
              </div>
            </div>
            <div className={styles.editMoneyField}>
              <label htmlFor="payroll-edit-kesintiler" className={styles.neg}>Kesintiler (−)</label>
              <div className={`${styles.editMoneyBox} ${styles.editMoneyDeduct}`}>
                <span>₺</span>
                <input id="payroll-edit-kesintiler" inputMode="decimal" placeholder="0,00" value={kesintiler} onChange={(e) => setKesintiler(e.target.value)} />
              </div>
            </div>
          </div>
          <p className={styles.editHint} id="payroll-edit-dersSaati-hint">
            Ders adedi yoklamadan gelir: «Yeniden Hesapla» işlenen ve ücrete dahil (karma/tam zamanlıda mesai dışı) dersleri yazar.
            Yoklaması olan öğretmende ders adedi elle değiştirilemez.
          </p>
        </section>

        <section className={styles.editSectionCard}>
          <label className={styles.editSectionTitle} htmlFor="payroll-edit-neden">Düzeltme nedeni (isteğe bağlı)</label>
          <textarea
            id="payroll-edit-neden"
            className={styles.editReason}
            rows={2}
            maxLength={500}
            placeholder="Örn. Ocak performans primi, yönetim kurulu kararı"
            value={neden}
            onChange={(e) => setNeden(e.target.value)}
          />
          <p className={styles.editHint}>Her düzeltme eski ve yeni tutarlarıyla bordronun işlem geçmişine yazılır.</p>
        </section>
      </div>
      <UnsavedChangesModal {...leaveDialogProps} confirmLabel="Değişiklikleri at" cancelLabel="Düzenlemeye dön" />
    </Modal>
  );
}
