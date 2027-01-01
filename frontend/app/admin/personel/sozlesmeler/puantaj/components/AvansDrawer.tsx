'use client';

import dayjs from 'dayjs';
import { Drawer } from 'antd';
import {
  AlertCircle,
  CalendarClock,
  CreditCard,
  Lock,
  Receipt,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import React, { useEffect, useMemo, useState } from 'react';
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
  h,
  rows,
  loading,
  actionError,
  onClearError,
  canFinansCancel,
  subeId,
  onClose,
  onSave,
  onDelete,
}: {
  h: Hakedis;
  rows: AvansKaydi[];
  loading: boolean;
  actionError?: string | null;
  onClearError?: () => void;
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

  const aylar = useMemo(
    () => Array.from({ length: 12 }, (_, i) => addMonths(h.yil, h.ay, i)),
    [h.yil, h.ay],
  );
  const hedef = aylar[Math.min(offset, aylar.length - 1)];
  const taksitSayisi = mod === 'toplu' ? 1 : taksit;
  const tutarSayi = parseMoneyInput(tutar);
  const plan = tutarSayi > 0 ? avansPlani(tutarSayi, hedef.yil, hedef.ay, taksitSayisi) : [];
  const sirali = [...rows].sort(
    (a, b) => a.mahsup_yil - b.mahsup_yil || a.mahsup_ay - b.mahsup_ay || a.id - b.id,
  );

  const buAyToplam = useMemo(
    () => rows.filter((a) => a.mahsup_yil === h.yil && a.mahsup_ay === h.ay).reduce((s, a) => s + a.tutar, 0),
    [rows, h.yil, h.ay],
  );
  const gelecekToplam = useMemo(
    () =>
      rows
        .filter((a) => a.mahsup_yil > h.yil || (a.mahsup_yil === h.yil && a.mahsup_ay > h.ay))
        .reduce((s, a) => s + a.tutar, 0),
    [rows, h.yil, h.ay],
  );
  const genelToplam = useMemo(() => rows.reduce((s, a) => s + a.tutar, 0), [rows]);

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
          data.gider_kategorileri.find(
            (k) => k.ad.toLowerCase().includes('avans') || k.ad.toLowerCase().includes('maaş'),
          )?.id ??
          data.gider_kategorileri[0]?.id ??
          '';
        setKategoriId(defaultKat);
        const defaultHesap = data.mali_hesaplar[0]?.id ?? '';
        const ms = defaultHesap
          ? data.odeme_yontemleri.filter((y) => y.mali_hesap_id === defaultHesap)
          : [];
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
    return () => {
      controller.abort();
    };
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

  const modelA = Boolean(secenekler?.model_a_enabled);
  const canPayFinance = Boolean(secenekler?.finans_write || secenekler?.finans_manage);
  const canSkipFinance = Boolean(secenekler?.finans_manage);
  const visibleError = finansErr || actionError || null;

  async function kaydet() {
    if (tutarSayi <= 0) return;
    setFinansErr(null);
    onClearError?.();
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
      setPaymentLines([
        {
          key: `avans_line_${Date.now()}`,
          mali_hesap_id: defaultHesap,
          odeme_yontemi_id: methods.length === 1 ? methods[0].id : '',
          tutar: '',
        },
      ]);
    }
    setSaving(false);
  }

  return (
    <Drawer
      open
      rootClassName={styles.bordroDrawer}
      title={
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span
            aria-hidden="true"
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'linear-gradient(135deg, #0061a6 0%, #0284c7 100%)',
              color: '#fff',
              flexShrink: 0,
            }}
          >
            <Wallet size={17} />
          </span>
          <div>
            <div style={{ lineHeight: 1.2 }}>Avans Yönetimi</div>
            <div className={styles.overlaySubtitle}>
              {h.personel_ad} · {AY_ADLARI[h.ay]} {h.yil} bordrosu
            </div>
          </div>
        </div>
      }
      width="min(960px, 100vw)"
      onClose={onClose}
      closable={!saving}
      keyboard={!saving}
      maskClosable={false}
      styles={{ body: { padding: 0 }, footer: { padding: 0 } }}
      footer={
        <div className={styles.sheetFoot}>
          <button type="button" className={styles.ghost} disabled={saving} onClick={onClose}>
            Kapat
          </button>
          <button
            type="button"
            className={styles.primary}
            disabled={saving || finansLoading || !secenekler || tutarSayi <= 0}
            onClick={kaydet}
          >
            {saving ? 'Kaydediliyor…' : tutarSayi > 0 ? `${fmtKurus(tutarSayi)} avansı kaydet` : 'Avansı kaydet'}
          </button>
        </div>
      }
    >
      <div className={styles.avansShell}>
        <div className={styles.avansMain}>
          {visibleError && (
            <div className={styles.avansErrorBanner} role="alert">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <span>{visibleError}</span>
              </div>
              <button
                type="button"
                className={styles.avansErrorClose}
                aria-label="Hata mesajını kapat"
                onClick={() => {
                  setFinansErr(null);
                  onClearError?.();
                }}
              >
                <X size={15} />
              </button>
            </div>
          )}

          {/* Temel bilgiler */}
          <section className={styles.avansCard} aria-label="Avans bilgileri">
            <div className={styles.avansCardHead}>
              <h3 className={styles.avansCardTitle}>
                <Receipt size={15} /> Avans Bilgileri
              </h3>
            </div>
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
                <input
                  id="avans-tutar"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={tutar}
                  onChange={(e) => {
                    setTutar(e.target.value);
                    if (finansErr) setFinansErr(null);
                  }}
                />
              </div>
            </div>
            <div className={styles.field}>
              <label htmlFor="avans-aciklama">Açıklama</label>
              <input
                id="avans-aciklama"
                value={aciklama}
                placeholder="İsteğe bağlı not…"
                onChange={(e) => setAciklama(e.target.value)}
              />
            </div>
          </section>

          {/* Mahsup planı */}
          <section className={styles.avansCard} aria-label="Mahsup planı">
            <div className={styles.avansCardHead}>
              <h3 className={styles.avansCardTitle}>
                <CalendarClock size={15} /> Kesim Planı
              </h3>
              <span className={styles.avansPill}>
                {offset === 0 ? 'Bu bordro' : `${offset} ay sonra`} · {AY_ADLARI[hedef.ay]} {hedef.yil}
              </span>
            </div>

            <div className={styles.avansMonthGrid} role="group" aria-label="Mahsup ayı">
              {aylar.map((a, i) => (
                <button
                  key={`${a.yil}-${a.ay}`}
                  type="button"
                  className={`${styles.avansMonthBtn} ${i === offset ? styles.avansMonthBtnOn : ''}`}
                  onClick={() => setOffset(i)}
                  aria-pressed={i === offset}
                >
                  {AY_KISA[a.ay]} {String(a.yil).slice(2)}
                </button>
              ))}
            </div>

            <div className={styles.modes} role="group" aria-label="Kesim şekli" style={{ marginTop: 2 }}>
              <button
                type="button"
                className={`${styles.mode} ${mod === 'toplu' ? styles.modeOn : ''}`}
                aria-pressed={mod === 'toplu'}
                onClick={() => setMod('toplu')}
              >
                Toplu kes
              </button>
              <button
                type="button"
                className={`${styles.mode} ${mod === 'bol' ? styles.modeOn : ''}`}
                aria-pressed={mod === 'bol'}
                onClick={() => setMod('bol')}
              >
                Aylara böl
              </button>
            </div>

            {mod === 'bol' && (
              <div className={styles.delay} style={{ marginTop: 0 }}>
                <button
                  type="button"
                  className={styles.step}
                  aria-label="Taksiti azalt"
                  disabled={taksit <= 2}
                  onClick={() => setTaksit((n) => Math.max(2, n - 1))}
                >
                  −
                </button>
                <div>
                  <strong>{taksit} eşit taksit</strong>
                  <span>{AY_ADLARI[hedef.ay]} {hedef.yil} itibarıyla her ay düşer</span>
                </div>
                <button
                  type="button"
                  className={styles.step}
                  aria-label="Taksiti artır"
                  disabled={taksit >= 24}
                  onClick={() => setTaksit((n) => Math.min(24, n + 1))}
                >
                  +
                </button>
              </div>
            )}

            <p className={styles.hint} style={{ margin: 0 }}>
              {mod === 'toplu'
                ? offset === 0
                  ? 'Tutarın tamamı seçili dönemin bordrosundan düşer.'
                  : `Tutarın tamamı ${AY_ADLARI[hedef.ay]} ${hedef.yil} bordrosundan tek seferde düşer.`
                : `Tutar ${taksit} aya bölünür; küsurat son taksite yazılır.`}
            </p>

            {plan.length > 0 && (
              <div className={styles.plan} style={{ margin: 0 }}>
                {plan.map((p) => (
                  <div key={`${p.yil}-${p.ay}`}>
                    <span>{AY_ADLARI[p.ay]} {p.yil}</span>
                    <b>{fmtKurus(p.tutar)}</b>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Finans çıkışı */}
          {finansLoading && (
            <section className={styles.avansCard}>
              <p className={styles.hint} style={{ margin: 0 }}>Finans ödeme seçenekleri yükleniyor…</p>
            </section>
          )}
          {modelA && secenekler && (
            <section className={styles.avansCard} aria-label="Finans çıkışı">
              <div className={styles.avansCardHead}>
                <h3 className={styles.avansCardTitle}>
                  <CreditCard size={15} /> Finans Çıkışı (Kasa / Banka)
                </h3>
              </div>
              {!skipFinans && (
                <>
                  <div className={styles.field}>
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
                <div style={{ paddingTop: 4 }}>
                  <label className={styles.skipLabel}>
                    <input
                      type="checkbox"
                      checked={skipFinans}
                      onChange={(e) => {
                        setSkipFinans(e.target.checked);
                        setFinansErr(null);
                      }}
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
                      placeholder="Gerekçe (en az 3 karakter, zorunlu)…"
                    />
                  )}
                </div>
              )}
            </section>
          )}
        </div>

        {/* Sağ panel: KPI ve kayıtlı avanslar */}
        <aside className={styles.avansSide} aria-label="Kayıtlı avans özeti">
          <div className={styles.avansKpiGrid}>
            <div className={styles.avansKpi}>
              <div className={styles.avansKpiLabel}>Bu bordrodan</div>
              <div className={`${styles.avansKpiVal} ${styles.avansKpiAccent}`}>
                {fmtPara(buAyToplam)}
              </div>
            </div>
            <div className={styles.avansKpi}>
              <div className={styles.avansKpiLabel}>Gelecek aylarda</div>
              <div className={styles.avansKpiVal}>{fmtPara(gelecekToplam)}</div>
            </div>
            <div className={`${styles.avansKpi} ${styles.avansKpiFull}`}>
              <div className={styles.avansKpiLabel}>Sözleşme toplam avans ({rows.length} kayıt)</div>
              <div className={styles.avansKpiVal}>{fmtPara(genelToplam)}</div>
            </div>
          </div>

          <div className={styles.avansHistList}>
            {loading ? (
              <div className={styles.avansEmpty}>Avans kayıtları yükleniyor…</div>
            ) : sirali.length === 0 ? (
              <div className={styles.avansEmpty}>Bu sözleşmede henüz kayıtlı avans yok.</div>
            ) : (
              sirali.map((a) => {
                const isThisMonth = a.mahsup_yil === h.yil && a.mahsup_ay === h.ay;
                const locked = Boolean(a.mahsup_kilitli);
                const allowed = !a.finans_gider_id || canFinansCancel;
                return (
                  <div key={a.id} className={styles.avansHistCard}>
                    <div className={styles.avansHistTop}>
                      <div>
                        <div className={styles.avansHistAmount}>{fmtKurus(a.tutar)}</div>
                        <div className={styles.avansHistMeta}>
                          Veriliş: {fmtTarih(a.tarih)}
                        </div>
                      </div>
                      {locked ? (
                        <button
                          type="button"
                          className={styles.avansActionBtn}
                          disabled
                          title={`Bordro ${a.mahsup_durum_display || 'kilitli'} olduğu için iptal edilemez.`}
                        >
                          <Lock size={12} /> Kilitli
                        </button>
                      ) : allowed ? (
                        <button
                          type="button"
                          className={styles.avansActionBtn}
                          onClick={() => onDelete(a)}
                        >
                          <Trash2 size={12} /> {a.finans_gider_id ? 'İptal et' : 'Sil'}
                        </button>
                      ) : (
                        <span
                          className={styles.avansPill}
                          title="Finans bağlantılı avansı iptal etmek için finans.write yetkisi gerekir."
                        >
                          Yetki yok
                        </span>
                      )}
                    </div>
                    <div className={styles.avansHistBadges}>
                      <span className={`${styles.avansPill} ${isThisMonth ? '' : styles.avansPillFuture}`}>
                        {a.mahsup_ay_display} {a.mahsup_yil}
                      </span>
                      {a.finans_gider_id && (
                        <span className={styles.avansPill}>Finans #{a.finans_gider_id}</span>
                      )}
                      {locked && (
                        <span className={`${styles.avansPill} ${styles.avansPillLock}`}>
                          <Lock size={10} /> {a.mahsup_durum_display || 'Kilitli'}
                        </span>
                      )}
                    </div>
                    {a.aciklama && <div className={styles.avansHistMeta}>{a.aciklama}</div>}
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>
    </Drawer>
  );
}
