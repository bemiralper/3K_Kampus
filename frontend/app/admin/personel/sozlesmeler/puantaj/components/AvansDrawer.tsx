'use client';

import dayjs from 'dayjs';
import { Drawer } from 'antd';
import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  CreditCard,
  Info,
  Lock,
  Plus,
  Receipt,
  Repeat,
  SlidersHorizontal,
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

type DrawerTab = 'yeni' | 'kayitli';
type ScheduleMode = 'bu_ay' | 'gelecek_ay' | 'ozel';

export default function AvansDrawer({
  h,
  candidates,
  onSelectHakedis,
  initialTab = 'yeni',
  rows,
  loading,
  actionError,
  onClearError,
  canFinansCancel,
  subeId,
  onClose,
  onSave,
  onMoveAvans,
  onDelete,
}: {
  h: Hakedis;
  candidates?: Hakedis[];
  onSelectHakedis?: (next: Hakedis) => void;
  initialTab?: DrawerTab;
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
  onMoveAvans: (avans: AvansKaydi, targetYil: number, targetAy: number) => Promise<boolean>;
  onDelete: (avans: AvansKaydi) => void;
}) {
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [tarih, setTarih] = useState(dayjs().format('YYYY-MM-DD'));
  const [tutar, setTutar] = useState('');
  const [aciklama, setAciklama] = useState('');

  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>(
    h.durum === 'HESAPLANDI' ? 'bu_ay' : 'gelecek_ay',
  );
  const [customOffset, setCustomOffset] = useState(h.durum === 'HESAPLANDI' ? 0 : 1);
  const [mod, setMod] = useState<'toplu' | 'bol'>('toplu');
  const [taksit, setTaksit] = useState(2);

  const [saving, setSaving] = useState(false);
  const [movingId, setMovingId] = useState<number | null>(null);
  const [editingMoveId, setEditingMoveId] = useState<number | null>(null);
  const [moveTargetKey, setMoveTargetKey] = useState<string>('');

  const [finansLoading, setFinansLoading] = useState(true);
  const [secenekler, setSecenekler] = useState<FinansOdemeSecenekleri | null>(null);
  const [kategoriId, setKategoriId] = useState<number | ''>('');
  const [paymentLines, setPaymentLines] = useState<PaymentLineDraft[]>([]);
  const [paymentExpanded, setPaymentExpanded] = useState(false);
  const [skipFinans, setSkipFinans] = useState(false);
  const [skipNedeni, setSkipNedeni] = useState('');
  const [finansErr, setFinansErr] = useState<string | null>(null);
  const [avansGrupId, setAvansGrupId] = useState(newAvansGroupId);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, h.id]);

  useEffect(() => {
    setScheduleMode(h.durum === 'HESAPLANDI' ? 'bu_ay' : 'gelecek_ay');
    setCustomOffset(h.durum === 'HESAPLANDI' ? 0 : 1);
  }, [h.id, h.durum]);

  const aylar = useMemo(
    () => Array.from({ length: 12 }, (_, i) => addMonths(h.yil, h.ay, i)),
    [h.yil, h.ay],
  );
  const activeOffset =
    scheduleMode === 'bu_ay' ? 0 : scheduleMode === 'gelecek_ay' ? 1 : customOffset;
  const hedef = aylar[Math.min(Math.max(0, activeOffset), aylar.length - 1)];
  const taksitSayisi = scheduleMode === 'ozel' && mod === 'bol' ? taksit : 1;
  const tutarSayi = parseMoneyInput(tutar);
  const plan = useMemo(
    () => (tutarSayi > 0 ? avansPlani(tutarSayi, hedef.yil, hedef.ay, taksitSayisi) : []),
    [tutarSayi, hedef.yil, hedef.ay, taksitSayisi],
  );
  const thisMonthDeduction = useMemo(() => {
    const match = plan.find((p) => p.yil === h.yil && p.ay === h.ay);
    return match ? match.tutar : 0;
  }, [plan, h.yil, h.ay]);
  const projectedNet = h.net_hakedis - thisMonthDeduction;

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
        const rawData = res.data;
        const activeAccounts = rawData.mali_hesaplar.filter((h) => h.aktif_mi !== false && !h.silindi_mi);
        const activeIds = new Set(activeAccounts.map((h) => h.id));
        const data = {
          ...rawData,
          mali_hesaplar: activeAccounts,
          odeme_yontemleri: rawData.odeme_yontemleri.filter((y) => !y.mali_hesap_id || activeIds.has(y.mali_hesap_id)),
        };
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
        const pickedMethod =
          ms.find((y) => y.ad.toLocaleLowerCase('tr').includes('havale'))?.id
          ?? ms[0]?.id
          ?? '';
        setPaymentLines([
          {
            key: 'avans_line_1',
            mali_hesap_id: defaultHesap,
            odeme_yontemi_id: pickedMethod,
            tutar: '',
          },
        ]);
        if (data.model_a_enabled && (!defaultKat || !defaultHesap || !pickedMethod)) {
          setPaymentExpanded(true);
        }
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

  const selectedKatName =
    secenekler?.gider_kategorileri.find((k) => k.id === kategoriId)?.ad || 'Kategori seçilmedi';
  const primaryLine = paymentLines[0];
  const selectedHesap = primaryLine
    ? secenekler?.mali_hesaplar.find((m) => m.id === Number(primaryLine.mali_hesap_id))
    : undefined;
  const selectedMethod = primaryLine
    ? secenekler?.odeme_yontemleri.find((y) => y.id === Number(primaryLine.odeme_yontemi_id))
    : undefined;

  const quickAmounts = useMemo(() => {
    const base = [1000, 2500, 5000, 10000];
    if (h.sabit_maas >= 4000) {
      const half = Math.round(h.sabit_maas / 2 / 500) * 500;
      if (half > 0 && !base.includes(half)) base.push(half);
    }
    return base.sort((a, b) => a - b).slice(0, 5);
  }, [h.sabit_maas]);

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
          setPaymentExpanded(true);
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
          setPaymentExpanded(true);
          setFinansErr('Gider kategorisi seçilmelidir.');
          return;
        }
        const checked = validatePaymentLines(paymentLines, tutarSayi);
        if (!checked.ok) {
          setPaymentExpanded(true);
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
      setScheduleMode(h.durum === 'HESAPLANDI' ? 'bu_ay' : 'gelecek_ay');
      setCustomOffset(h.durum === 'HESAPLANDI' ? 0 : 1);
      setMod('toplu');
      setTaksit(2);
      setSkipFinans(false);
      setSkipNedeni('');
      setAvansGrupId(newAvansGroupId());
      const defaultHesap = secenekler.mali_hesaplar[0]?.id ?? '';
      const methods = defaultHesap
        ? secenekler.odeme_yontemleri.filter((y) => y.mali_hesap_id === defaultHesap)
        : [];
      const picked =
        methods.find((y) => y.ad.toLocaleLowerCase('tr').includes('havale'))?.id
        ?? methods[0]?.id
        ?? '';
      setPaymentLines([
        {
          key: `avans_line_${Date.now()}`,
          mali_hesap_id: defaultHesap,
          odeme_yontemi_id: picked,
          tutar: '',
        },
      ]);
      setPaymentExpanded(false);
      setTab('kayitli');
    }
    setSaving(false);
  }

  async function moveToMonth(avans: AvansKaydi, targetYil: number, targetAy: number) {
    setMovingId(avans.id);
    setFinansErr(null);
    onClearError?.();
    const ok = await onMoveAvans(avans, targetYil, targetAy);
    setMovingId(null);
    if (ok) {
      setEditingMoveId(null);
      setMoveTargetKey('');
    }
  }

  const moveOptions = useMemo(
    () =>
      aylar.map((a) => ({
        value: `${a.yil}-${a.ay}`,
        label: `${AY_ADLARI[a.ay]} ${a.yil}`,
      })),
    [aylar],
  );

  const canAddHere = tab === 'yeni';

  return (
    <Drawer
      open
      rootClassName={styles.bordroDrawer}
      title={
        <div className={styles.drawerTitle}>
          <span className={styles.avDrawIcon} aria-hidden="true">
            <Wallet size={18} />
          </span>
          <div className={styles.drawerHeadInfo}>
            <div className={styles.drawerTitleMain}>
              <strong>Avans</strong>
              <span className={styles.typeBadge}>{AY_ADLARI[h.ay]} {h.yil}</span>
            </div>
            <div className={styles.overlaySubtitle}>
              {h.personel_ad} · Mevcut net: {fmtPara(h.net_hakedis)}
            </div>
          </div>
        </div>
      }
      width="min(540px, 100vw)"
      onClose={onClose}
      closable={!saving && movingId === null}
      keyboard={!saving && movingId === null}
      maskClosable={false}
      styles={{ body: { padding: 0 }, footer: { padding: 0 } }}
      footer={
        <div className={styles.drawerFoot}>
          <button
            type="button"
            className={styles.ghost}
            disabled={saving || movingId !== null}
            onClick={onClose}
          >
            Kapat
          </button>
          {canAddHere && (
            <button
              type="button"
              className={styles.primary}
              disabled={saving || finansLoading || !secenekler || tutarSayi <= 0}
              onClick={kaydet}
            >
              {saving
                ? 'Kaydediliyor…'
                : tutarSayi > 0
                  ? `${fmtPara(tutarSayi)} avans ver`
                  : 'Avans ver'}
            </button>
          )}
        </div>
      }
    >
      <div className={styles.avBody}>
        {/* Sekme geçişi: Yeni Avans / Kayıtlılar */}
        <div className={styles.avTabs} role="tablist" aria-label="Avans görünümü">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'yeni'}
            className={`${styles.avTabBtn} ${tab === 'yeni' ? styles.avTabBtnOn : ''}`}
            onClick={() => setTab('yeni')}
          >
            <Plus size={14} aria-hidden />
            <span>Yeni Avans Ver</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'kayitli'}
            className={`${styles.avTabBtn} ${tab === 'kayitli' ? styles.avTabBtnOn : ''}`}
            onClick={() => setTab('kayitli')}
          >
            <Receipt size={14} aria-hidden />
            <span>Kayıtlı Avanslar ({rows.length})</span>
          </button>
        </div>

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

        {tab === 'yeni' ? (
          <div className={styles.avFormStack}>
            {/* Hızlı personel seçici (üst çubuktan açıldıysa) */}
            {candidates && candidates.length > 0 && onSelectHakedis && (
              <div className={styles.field}>
                <label htmlFor="avans-personel">Personel</label>
                <PortalSelect
                  id="avans-personel"
                  ariaLabel="Personel seç"
                  fullWidth
                  size="sm"
                  searchable
                  value={h.id}
                  onChange={(val) => {
                    const picked = candidates.find((c) => c.id === Number(val));
                    if (picked) onSelectHakedis(picked);
                  }}
                  options={candidates.map((c) => ({
                    value: c.id,
                    label: `${c.personel_ad} · Net ${fmtPara(c.net_hakedis)}`,
                  }))}
                />
              </div>
            )}

            {/* Canlı bordro etkisi özeti */}
            <div
              className={`${styles.avImpact} ${thisMonthDeduction > 0 ? styles.avImpactActive : styles.avImpactLater}`}
              role="status"
            >
              {thisMonthDeduction > 0 ? (
                <>
                  <div className={styles.avImpactLabel}>
                    <CheckCircle2 size={14} aria-hidden />
                    <span>{AY_ADLARI[h.ay]} {h.yil} bordrosundan düşülür</span>
                  </div>
                  <div className={styles.avImpactEquation}>
                    <span>{fmtPara(h.net_hakedis)}</span>
                    <ArrowRight size={14} aria-hidden />
                    <strong className={projectedNet < 0 ? styles.neg : undefined}>
                      {fmtPara(projectedNet)}
                    </strong>
                  </div>
                </>
              ) : (
                <>
                  <div className={styles.avImpactLabel}>
                    <Info size={14} aria-hidden />
                    <span>
                      <strong>{AY_ADLARI[h.ay]} {h.yil} neti değişmez ({fmtPara(h.net_hakedis)}).</strong>
                      {' '}Kesinti {AY_ADLARI[hedef.ay]} {hedef.yil} bordrosunda yapılır.
                    </span>
                  </div>
                </>
              )}
            </div>

            {/* 1) Tutar */}
            <section className={styles.avStepCard}>
              <label htmlFor="avans-tutar" className={styles.avStepLabel}>
                1 · Ne kadar avans?
              </label>
              <div className={styles.avAmountBox}>
                <span>₺</span>
                <input
                  id="avans-tutar"
                  inputMode="decimal"
                  autoFocus
                  placeholder="0,00"
                  value={tutar}
                  onChange={(e) => {
                    setTutar(e.target.value);
                    if (finansErr) setFinansErr(null);
                  }}
                />
              </div>
              <div className={styles.avQuickChips} role="group" aria-label="Hızlı tutar seçimi">
                {quickAmounts.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className={`${styles.avQuickChip} ${tutarSayi === amt ? styles.avQuickChipOn : ''}`}
                    onClick={() => setTutar(String(amt))}
                  >
                    {fmtPara(amt)}
                  </button>
                ))}
              </div>
            </section>

            {/* 2) Hangi bordrodan düşülsün */}
            <section className={styles.avStepCard}>
              <div className={styles.avStepLabel}>2 · Hangi bordrodan düşülsün?</div>
              <div className={styles.avMonthChoiceGrid} role="group" aria-label="Kesim zamanı">
                <button
                  type="button"
                  className={`${styles.avChoiceBtn} ${scheduleMode === 'bu_ay' ? styles.avChoiceBtnOn : ''}`}
                  disabled={h.durum !== 'HESAPLANDI'}
                  title={h.durum !== 'HESAPLANDI' ? 'Bu ay bordrosu kilitli olduğu için sonraki aydan kesilmelidir.' : undefined}
                  onClick={() => setScheduleMode('bu_ay')}
                >
                  <strong>Bu ay</strong>
                  <small>{AY_ADLARI[h.ay]} {h.yil}</small>
                </button>
                <button
                  type="button"
                  className={`${styles.avChoiceBtn} ${scheduleMode === 'gelecek_ay' ? styles.avChoiceBtnOn : ''}`}
                  onClick={() => setScheduleMode('gelecek_ay')}
                >
                  <strong>Gelecek ay</strong>
                  <small>{AY_ADLARI[aylar[1].ay]} {aylar[1].yil}</small>
                </button>
                <button
                  type="button"
                  className={`${styles.avChoiceBtn} ${scheduleMode === 'ozel' ? styles.avChoiceBtnOn : ''}`}
                  onClick={() => setScheduleMode('ozel')}
                >
                  <strong>Taksit / Başka</strong>
                  <small>{scheduleMode === 'ozel' ? `${taksitSayisi} ay` : 'Özelleştir'}</small>
                </button>
              </div>

              {scheduleMode === 'ozel' && (
                <div className={styles.avCustomBox}>
                  <div className={styles.avansMonthGrid} role="group" aria-label="Başlangıç ayı">
                    {aylar.map((a, i) => (
                      <button
                        key={`${a.yil}-${a.ay}`}
                        type="button"
                        disabled={i === 0 && h.durum !== 'HESAPLANDI'}
                        className={`${styles.avansMonthBtn} ${i === customOffset ? styles.avansMonthBtnOn : ''}`}
                        onClick={() => setCustomOffset(i)}
                        aria-pressed={i === customOffset}
                      >
                        {AY_KISA[a.ay]} {String(a.yil).slice(2)}
                      </button>
                    ))}
                  </div>
                  <div className={styles.modes} role="group" aria-label="Kesim şekli">
                    <button
                      type="button"
                      className={`${styles.mode} ${mod === 'toplu' ? styles.modeOn : ''}`}
                      onClick={() => setMod('toplu')}
                    >
                      Tek seferde kes
                    </button>
                    <button
                      type="button"
                      className={`${styles.mode} ${mod === 'bol' ? styles.modeOn : ''}`}
                      onClick={() => setMod('bol')}
                    >
                      <Repeat size={13} aria-hidden /> Aylara böl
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
                        <span>{AY_ADLARI[hedef.ay]} {hedef.yil} başlangıçlı</span>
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
                </div>
              )}
            </section>

            {/* 3) Ödeme kaynağı + Tarih/Açıklama */}
            <section className={styles.avStepCard}>
              <div className={styles.avStepHeadRow}>
                <span className={styles.avStepLabel}>3 · Ödeme kaynağı ve detay</span>
                {modelA && secenekler && (
                  <button
                    type="button"
                    className={styles.avLinkBtn}
                    onClick={() => setPaymentExpanded((v) => !v)}
                  >
                    <SlidersHorizontal size={12} aria-hidden />
                    <span>{paymentExpanded ? 'Özetle' : 'Değiştir / Böl'}</span>
                  </button>
                )}
              </div>

              {finansLoading ? (
                <p className={styles.hint} style={{ margin: 0 }}>Finans hesapları yükleniyor…</p>
              ) : modelA && secenekler && !paymentExpanded && !skipFinans ? (
                <div className={styles.avPaySummary}>
                  <CreditCard size={16} aria-hidden />
                  <div>
                    <strong>{selectedHesap?.ad || 'Hesap seçilmedi'}</strong>
                    <span>
                      {[selectedMethod?.ad || 'Yöntem seçilmedi', selectedKatName].filter(Boolean).join(' · ')}
                    </span>
                  </div>
                  <ChevronDown size={15} aria-hidden className={styles.avPayChevron} onClick={() => setPaymentExpanded(true)} />
                </div>
              ) : modelA && secenekler ? (
                <div className={styles.avPayExpanded}>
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
                    <div style={{ paddingTop: 2 }}>
                      <label className={styles.skipLabel}>
                        <input
                          type="checkbox"
                          checked={skipFinans}
                          onChange={(e) => {
                            setSkipFinans(e.target.checked);
                            setFinansErr(null);
                          }}
                        />
                        <span>İstisna: Kasa/banka hareketi oluşturmadan kaydet</span>
                      </label>
                      {skipFinans && (
                        <input
                          type="text"
                          aria-label="Finans kaydı olmadan avans gerekçesi"
                          className={styles.skipInput}
                          value={skipNedeni}
                          onChange={(e) => setSkipNedeni(e.target.value)}
                          placeholder="Gerekçe (en az 3 karakter)…"
                        />
                      )}
                    </div>
                  )}
                </div>
              ) : null}

              <div className={styles.grid2}>
                <div className={styles.field}>
                  <label htmlFor="avans-tarih">Ödeme tarihi</label>
                  <AppDatePicker
                    id="avans-tarih"
                    ariaLabel="Ödeme tarihi"
                    value={tarih}
                    onChange={(iso) => setTarih(iso || tarih)}
                    allowClear={false}
                    disableFuture
                  />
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
              </div>
              <p className={styles.hint} style={{ margin: 0 }}>
                Ödeme tarihi kasa/banka çıkış tarihidir; kesim ayı yukarıda seçilen bordro ayıdır.
              </p>
            </section>
          </div>
        ) : (
          /* Kayıtlı Avanslar — tek tıkla "Bu aya al" / "Ay değiştir" */
          <div className={styles.avHistWrap}>
            <div className={styles.avansKpiGrid}>
              <div className={styles.avansKpi}>
                <div className={styles.avansKpiLabel}>{AY_KISA[h.ay]} {String(h.yil).slice(2)} kesilen</div>
                <div className={`${styles.avansKpiVal} ${styles.avansKpiAccent}`}>
                  {fmtPara(buAyToplam)}
                </div>
              </div>
              <div className={styles.avansKpi}>
                <div className={styles.avansKpiLabel}>Gelecek aylarda</div>
                <div className={styles.avansKpiVal}>{fmtPara(gelecekToplam)}</div>
              </div>
            </div>

            <div className={styles.avansHistList}>
              {loading ? (
                <div className={styles.avansEmpty}>Avans kayıtları yükleniyor…</div>
              ) : sirali.length === 0 ? (
                <div className={styles.avansEmpty}>
                  Bu sözleşmede henüz kayıtlı avans yok.
                </div>
              ) : (
                sirali.map((a) => {
                  const isThisMonth = a.mahsup_yil === h.yil && a.mahsup_ay === h.ay;
                  const locked = Boolean(a.mahsup_kilitli);
                  const allowed = !a.finans_gider_id || canFinansCancel;
                  const canMoveToThisMonth = !locked && !isThisMonth && h.durum === 'HESAPLANDI';
                  const isMoving = movingId === a.id;
                  const isPickingMonth = editingMoveId === a.id;

                  return (
                    <div key={a.id} className={styles.avansHistCard}>
                      <div className={styles.avansHistTop}>
                        <div>
                          <div className={styles.avansHistAmount}>{fmtKurus(a.tutar)}</div>
                          <div className={styles.avansHistMeta}>
                            Ödeme: {fmtTarih(a.tarih)}
                            {a.finans_gider_id ? ` · Finans #${a.finans_gider_id}` : ''}
                          </div>
                        </div>
                        <div className={styles.avHistBtns}>
                          {locked ? (
                            <span className={`${styles.avansPill} ${styles.avansPillLock}`}>
                              <Lock size={10} /> {a.mahsup_durum_display || 'Kilitli'}
                            </span>
                          ) : allowed ? (
                            <button
                              type="button"
                              className={styles.avansActionBtn}
                              disabled={isMoving}
                              onClick={() => onDelete(a)}
                            >
                              <Trash2 size={12} /> {a.finans_gider_id ? 'İptal' : 'Sil'}
                            </button>
                          ) : (
                            <span className={styles.avansPill}>Yetki yok</span>
                          )}
                        </div>
                      </div>

                      <div className={styles.avansHistBadges}>
                        <span className={`${styles.avansPill} ${isThisMonth ? '' : styles.avansPillFuture}`}>
                          <CalendarClock size={11} aria-hidden /> Kesim: {a.mahsup_ay_display} {a.mahsup_yil}
                        </span>
                        {a.aciklama && <span className={styles.avHistNote}>{a.aciklama}</span>}
                      </div>

                      {!locked && (
                        <div className={styles.avMoveBar}>
                          {canMoveToThisMonth && (
                            <button
                              type="button"
                              className={styles.avMovePrimary}
                              disabled={isMoving}
                              onClick={() => void moveToMonth(a, h.yil, h.ay)}
                            >
                              {isMoving ? 'Taşınıyor…' : `${AY_KISA[h.ay]} ${String(h.yil).slice(2)} bordrosuna al`}
                            </button>
                          )}
                          <button
                            type="button"
                            className={styles.avMoveGhost}
                            disabled={isMoving}
                            onClick={() => {
                              if (isPickingMonth) {
                                setEditingMoveId(null);
                              } else {
                                setEditingMoveId(a.id);
                                setMoveTargetKey(`${a.mahsup_yil}-${a.mahsup_ay}`);
                              }
                            }}
                          >
                            {isPickingMonth ? 'Vazgeç' : 'Başka aya taşı'}
                          </button>
                        </div>
                      )}

                      {isPickingMonth && !locked && (
                        <div className={styles.avMovePicker}>
                          <PortalSelect
                            ariaLabel="Hedef kesim ayı"
                            size="sm"
                            fullWidth
                            value={moveTargetKey}
                            onChange={(val) => setMoveTargetKey(String(val))}
                            options={moveOptions}
                          />
                          <button
                            type="button"
                            className={styles.miniPrimary}
                            disabled={isMoving || !moveTargetKey || moveTargetKey === `${a.mahsup_yil}-${a.mahsup_ay}`}
                            onClick={() => {
                              const [ty, tm] = moveTargetKey.split('-').map(Number);
                              if (ty && tm) void moveToMonth(a, ty, tm);
                            }}
                          >
                            Taşı
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </Drawer>
  );
}
