'use client';

import dayjs from 'dayjs';
import { Drawer } from 'antd';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import AppDatePicker from '@/components/ui/AppDatePicker';
import PortalSelect from '@/components/ui/PortalSelect';
import { fetchFinansOdemeSecenekleri } from '../../services/api';
import {
  PaymentLinesEditor,
  validatePaymentLines,
  type PaymentLineDraft,
} from '../../components/BordroOdemeModal';
import type {
  AvansKaydi,
  FinansOdemeSatiri,
  FinansOdemeSecenekleri,
  Hakedis,
} from '../../types';
import { AY_ADLARI } from '../../types';
import { fmtTarih } from '../../lib/contractCalc';
import {
  AY_KISA,
  addMonths,
  avansPlani,
  fmtKurus,
  fmtPara,
  newAvansGroupId,
  parseMoneyInput,
} from '../bordro-utils';
import styles from '../bordro.module.css';

export default function AvansDrawer({
  h, rows, loading, canFinansCancel, subeId, onClose, onSave, onDelete,
}: {
  h: Hakedis;
  rows: AvansKaydi[];
  loading: boolean;
  canFinansCancel: boolean;
  subeId?: number | null;
  onClose: () => void;
  onSave: (form: {
    tarih: string;
    tutar: number;
    aciklama: string;
    mahsup_yil: number;
    mahsup_ay: number;
    taksit_sayisi: number;
    avans_grup_id: string;
    gider_kategorisi_id?: number;
    odemeler?: FinansOdemeSatiri[];
    skip_finans?: boolean;
    skip_finans_nedeni?: string;
  }) => Promise<boolean>;
  onDelete: (avans: AvansKaydi) => void;
}) {
  const [tarih, setTarih] = useState(dayjs().format('YYYY-MM-DD'));
  const [tutar, setTutar] = useState('');
  const [aciklama, setAciklama] = useState('');
  const [mod, setMod] = useState<'toplu' | 'bol'>('toplu');
  const [offset, setOffset] = useState(0);
  const [taksit, setTaksit] = useState(2);
  const [saving, setSaving] = useState(false);
  const [finansLoading, setFinansLoading] = useState(true);
  const [secenekler, setSecenekler] = useState<FinansOdemeSecenekleri | null>(null);
  const [kategoriId, setKategoriId] = useState<number | ''>('');
  const [paymentLines, setPaymentLines] = useState<PaymentLineDraft[]>([]);
  const [skipFinans, setSkipFinans] = useState(false);
  const [skipNedeni, setSkipNedeni] = useState('');
  const [finansErr, setFinansErr] = useState<string | null>(null);
  const [avansGrupId, setAvansGrupId] = useState(newAvansGroupId);
  const railRef = useRef<HTMLDivElement>(null);

  const aylar = useMemo(
    () => Array.from({ length: 18 }, (_, i) => addMonths(h.yil, h.ay, i)),
    [h.yil, h.ay],
  );
  const hedef = aylar[Math.min(offset, aylar.length - 1)];
  const taksitSayisi = mod === 'toplu' ? 1 : taksit;
  const tutarSayi = parseMoneyInput(tutar);
  const plan = tutarSayi > 0 ? avansPlani(tutarSayi, hedef.yil, hedef.ay, taksitSayisi) : [];
  const sirali = [...rows].sort((a, b) => a.mahsup_yil - b.mahsup_yil || a.mahsup_ay - b.mahsup_ay || a.id - b.id);

  useEffect(() => {
    const controller = new AbortController();
    setFinansLoading(true);
    fetchFinansOdemeSecenekleri(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        if (!res.success || !res.data) {
          setFinansErr(res.error || 'Finans ödeme seçenekleri yüklenemedi.');
          return;
        }
        const data = res.data;
        setSecenekler(data);
        const defaultKat =
          data.gider_kategorileri.find((k) => k.ad.toLowerCase().includes('avans') || k.ad.toLowerCase().includes('maaş'))?.id ??
          data.gider_kategorileri[0]?.id ??
          '';
        setKategoriId(defaultKat);
        const defaultHesap = data.mali_hesaplar[0]?.id ?? '';
        const ms = defaultHesap ? data.odeme_yontemleri.filter((y) => y.mali_hesap_id === defaultHesap) : [];
        setPaymentLines([
          {
            key: 'avans_line_1',
            mali_hesap_id: defaultHesap,
            odeme_yontemi_id: ms.length === 1 ? ms[0].id : '',
            tutar: '',
          },
        ]);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFinansErr('Finans ödeme seçenekleri yüklenemedi.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setFinansLoading(false);
      });
    return () => { controller.abort(); };
  }, []);

  useEffect(() => {
    if (paymentLines.length === 1) {
      const nextVal = tutarSayi > 0 ? tutarSayi.toFixed(2) : '';
      setPaymentLines((prev) =>
        prev.length === 1 && prev[0].tutar !== nextVal
          ? [{ ...prev[0], tutar: nextVal }]
          : prev,
      );
    }
  }, [tutarSayi]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    railRef.current?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [offset]);

  const modelA = Boolean(secenekler?.model_a_enabled);
  const canPayFinance = Boolean(secenekler?.finans_write || secenekler?.finans_manage);
  const canSkipFinance = Boolean(secenekler?.finans_manage);

  async function kaydet() {
    if (tutarSayi <= 0) return;
    setFinansErr(null);
    if (!secenekler) {
      setFinansErr('Finans ödeme seçenekleri yüklenmeden avans kaydedilemez.');
      return;
    }

    let extra: {
      gider_kategorisi_id?: number;
      odemeler?: FinansOdemeSatiri[];
      skip_finans?: boolean;
      skip_finans_nedeni?: string;
    } = {};

    if (modelA) {
      if (skipFinans) {
        if (skipNedeni.trim().length < 3) {
          setFinansErr('Finans kaydı olmadan avans girmek için gerekçe yazılmalıdır.');
          return;
        }
        extra = { skip_finans: true, skip_finans_nedeni: skipNedeni.trim() };
      } else {
        if (!canPayFinance) {
          setFinansErr('Kasadan/bankadan avans ödemesi için finans.write yetkisi gerekir.');
          return;
        }
        if (!kategoriId) {
          setFinansErr('Gider kategorisi seçilmelidir.');
          return;
        }
        const checked = validatePaymentLines(paymentLines, tutarSayi);
        if (!checked.ok) {
          setFinansErr(checked.error);
          return;
        }
        extra = { gider_kategorisi_id: Number(kategoriId), odemeler: checked.payload };
      }
    }

    setSaving(true);
    const ok = await onSave({
      tarih,
      tutar: tutarSayi,
      avans_grup_id: avansGrupId,
      aciklama,
      mahsup_yil: hedef.yil,
      mahsup_ay: hedef.ay,
      taksit_sayisi: taksitSayisi,
      ...extra,
    });
    if (ok) {
      setTutar('');
      setAciklama('');
      setMod('toplu');
      setOffset(0);
      setTaksit(2);
      setSkipFinans(false);
      setSkipNedeni('');
      setAvansGrupId(newAvansGroupId());
      const defaultHesap = secenekler.mali_hesaplar[0]?.id ?? '';
      const methods = defaultHesap
        ? secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === defaultHesap)
        : [];
      setPaymentLines([{
        key: `avans_line_${Date.now()}`,
        mali_hesap_id: defaultHesap,
        odeme_yontemi_id: methods.length === 1 ? methods[0].id : '',
        tutar: '',
      }]);
    }
    setSaving(false);
  }

  return (
    <Drawer
      open
      rootClassName={styles.bordroDrawer}
      title={<div>Avans <div className={styles.overlaySubtitle}>{h.personel_ad} · {AY_ADLARI[h.ay]} {h.yil}</div></div>}
      width="min(920px, 100vw)"
      onClose={onClose}
      closable={!saving}
      keyboard={!saving}
      maskClosable={false}
      styles={{ body: { padding: 0 }, footer: { padding: 0 } }}
      footer={
        <div className={styles.sheetFoot}>
          <button type="button" className={styles.ghost} disabled={saving} onClick={onClose}>Vazgeç</button>
          <button type="button" className={styles.primary} disabled={saving || finansLoading || !secenekler || tutarSayi <= 0} onClick={kaydet}>
            {saving ? 'Kaydediliyor…' : 'Avansı kaydet'}
          </button>
        </div>
      }
    >
        <div className={styles.drawerBody}>
          <div>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <label htmlFor="avans-tarih">Veriliş tarihi</label>
                <AppDatePicker
                  id="avans-tarih"
                  ariaLabel="Veriliş tarihi"
                  value={tarih}
                  onChange={(iso) => setTarih(iso || tarih)}
                  allowClear={false}
                  disableFuture
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="avans-tutar">Tutar (₺)</label>
                <input id="avans-tutar" inputMode="decimal" placeholder="0" value={tutar} onChange={(e) => setTutar(e.target.value)} />
              </div>
            </div>
            <div className={styles.field} style={{ marginTop: 10 }}>
              <label htmlFor="avans-aciklama">Açıklama</label>
              <input id="avans-aciklama" value={aciklama} placeholder="İsteğe bağlı" onChange={(e) => setAciklama(e.target.value)} />
            </div>

            <p className={styles.groupLabel}>Ne zaman kesilsin</p>
            <div className={styles.delay}>
              <button type="button" className={styles.step} aria-label="Daha erken" disabled={offset === 0} onClick={() => setOffset((n) => Math.max(0, n - 1))}>−</button>
              <div>
                <strong>{offset === 0 ? 'Bu ay' : `${offset} ay sonra`}</strong>
                <span>{AY_ADLARI[hedef.ay]} {hedef.yil}</span>
              </div>
              <button type="button" className={styles.step} aria-label="Daha ileri" disabled={offset >= aylar.length - 1} onClick={() => setOffset((n) => Math.min(aylar.length - 1, n + 1))}>+</button>
            </div>
            <div className={styles.monthRail} ref={railRef} role="group" aria-label="Mahsup ayı">
              {aylar.map((a, i) => (
                <button
                  key={`${a.yil}-${a.ay}`}
                  type="button"
                  className={`${styles.monthChip} ${i === offset ? styles.monthChipOn : ''}`}
                  onClick={() => setOffset(i)}
                  aria-pressed={i === offset}
                >
                  {AY_KISA[a.ay]} {String(a.yil).slice(2)}
                </button>
              ))}
            </div>

            <div className={styles.modes} role="group" aria-label="Kesim şekli">
              <button type="button" className={`${styles.mode} ${mod === 'toplu' ? styles.modeOn : ''}`} aria-pressed={mod === 'toplu'} onClick={() => setMod('toplu')}>
                Toplu kes
              </button>
              <button type="button" className={`${styles.mode} ${mod === 'bol' ? styles.modeOn : ''}`} aria-pressed={mod === 'bol'} onClick={() => setMod('bol')}>
                Aylara böl
              </button>
            </div>
            {mod === 'bol' && (
              <div className={styles.delay}>
                <button type="button" className={styles.step} aria-label="Taksiti azalt" disabled={taksit <= 2} onClick={() => setTaksit((n) => Math.max(2, n - 1))}>−</button>
                <div>
                  <strong>{taksit} taksit</strong>
                  <span>{AY_ADLARI[hedef.ay]} {hedef.yil} tarihinden itibaren</span>
                </div>
                <button type="button" className={styles.step} aria-label="Taksiti artır" disabled={taksit >= 24} onClick={() => setTaksit((n) => Math.min(24, n + 1))}>+</button>
              </div>
            )}
            <p className={styles.hint}>
              {mod === 'toplu'
                ? (offset === 0
                  ? 'Tutarın tamamı bu ayın bordrosundan düşer.'
                  : `Tutarın tamamı ${offset} ay sonra, ${AY_ADLARI[hedef.ay]} ${hedef.yil} bordrosundan tek seferde düşer.`)
                : `Tutar ${taksit} eşit aya bölünür. İlk kesim ${AY_ADLARI[hedef.ay]} ${hedef.yil}.`}
            </p>
            {plan.length > 0 && (
              <div className={styles.plan}>
                {plan.map((p) => (
                  <div key={`${p.yil}-${p.ay}`}>
                    <span>{AY_ADLARI[p.ay]} {p.yil}</span>
                    <b>{fmtKurus(p.tutar)}</b>
                  </div>
                ))}
              </div>
            )}

            {finansLoading && (
              <p className={styles.hint}>Finans ödeme seçenekleri yükleniyor…</p>
            )}
            {finansErr && !secenekler && (
              <div className={styles.finansErrBox}>{finansErr}</div>
            )}
            {modelA && secenekler && (
              <div className={styles.finansSection}>
                <p className={styles.groupLabel}>Finans Çıkışı (Bugün Kasadan/Bankadan Düşülecek)</p>
                {finansErr && (
                  <div className={styles.finansErrBox}>{finansErr}</div>
                )}
                {!skipFinans && (
                  <>
                    <div className={styles.field} style={{ marginBottom: 10 }}>
                      <label htmlFor="avans-kategori">Gider Kategorisi</label>
                      <PortalSelect
                        id="avans-kategori"
                        ariaLabel="Gider Kategorisi"
                        fullWidth
                        size="sm"
                        value={kategoriId}
                        onChange={(val) => setKategoriId(val ? Number(val) : '')}
                        placeholder="Kategori seçin…"
                        options={[
                          { value: '', label: 'Kategori seçin…' },
                          ...secenekler.gider_kategorileri.map((k) => ({ value: k.id, label: k.ad })),
                        ]}
                      />
                    </div>
                    <PaymentLinesEditor
                      expectedTotal={tutarSayi}
                      lines={paymentLines}
                      onChange={setPaymentLines}
                      secenekler={secenekler}
                      disabled={saving || !canPayFinance}
                      subeId={subeId}
                      amountLabel="Avans"
                      compact
                    />
                  </>
                )}
                {canSkipFinance && (
                  <div style={{ marginTop: 10 }}>
                    <label className={styles.skipLabel}>
                      <input
                        type="checkbox"
                        checked={skipFinans}
                        onChange={(e) => setSkipFinans(e.target.checked)}
                      />
                      <span>İstisna: Finans kaydı olmadan avans gir</span>
                    </label>
                    {skipFinans && (
                      <input
                        type="text"
                        aria-label="Finans kaydı olmadan avans gerekçesi"
                        className={styles.skipInput}
                        value={skipNedeni}
                        onChange={(e) => setSkipNedeni(e.target.value)}
                        placeholder="Gerekçe (zorunlu)…"
                      />
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <p className={styles.groupLabel}>Kayıtlı avanslar ({rows.length})</p>
            {loading ? <p className={styles.hint}>Yükleniyor…</p> : sirali.length === 0 ? (
              <p className={styles.hint}>Henüz avans yok.</p>
            ) : (
              <>
                {sirali.map((a) => (
                  <div key={a.id} className={styles.avansItem}>
                    <div>
                      <b>{fmtKurus(a.tutar)}</b>
                      <span className={styles.meta}> · {a.mahsup_ay_display} {a.mahsup_yil}</span>
                      {a.finans_gider_id && (
                        <span className={styles.meta}> · Finans #{a.finans_gider_id}</span>
                      )}
                      <div className={styles.meta}>
                        {fmtTarih(a.tarih)}
                        {a.aciklama ? ` — ${a.aciklama}` : ''}
                      </div>
                    </div>
                    {(!a.finans_gider_id || canFinansCancel) ? (
                      <button type="button" className={styles.textBtn} onClick={() => onDelete(a)}>
                        {a.finans_gider_id ? 'İptal et' : 'Sil'}
                      </button>
                    ) : (
                      <span className={styles.muted} title="Finans bağlantılı avansı iptal etmek için finans.write yetkisi gerekir.">
                        İptal yetkisi yok
                      </span>
                    )}
                  </div>
                ))}
                <p className={styles.hint}>Toplam {fmtPara(rows.reduce((s, a) => s + a.tutar, 0))}</p>
              </>
            )}
          </div>
        </div>
    </Drawer>
  );
}

