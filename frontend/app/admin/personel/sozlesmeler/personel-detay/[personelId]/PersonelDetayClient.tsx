'use client';

import React, { useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Alert } from 'antd';
import {
  ArrowLeft, ArrowUpRight, CheckCircle2, ChevronRight, Download, Eye,
  FileText, Landmark, RefreshCw, UserCheck, Wallet,
} from 'lucide-react';
import AuraSelect from '@/app/ogrenciler/[id]/components/AuraSelect';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { useKurum } from '@/lib/contexts/KurumContext';
import SozlesmePdfPreview from '../../components/SozlesmePdfPreview';
import { BordroIbanLine } from '../../components/BordroIbanLine';
import {
  AY_ADLARI, DURUM_LABELS, odemeHesapMetni,
  type AvansKaydi, type Hakedis, type PersonelOdemeGecmisi, type PersonelOdemeGecmisiSozlesme,
} from '../../types';
import {
  downloadPersonelOdemeGecmisiPdf, fetchBordroPdfTekil, fetchPersonelOdemeGecmisi,
} from '../../services/api';
import s from './payment-history.module.css';

const SOZLESMELER_URL = '/admin/personel/sozlesmeler';
const para = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const saat = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 });
const tarihFmt = (value?: string | null) => (value ? value.slice(0, 10).split('-').reverse().join('.') : '—');
const donemLabel = (ay: number, yil: number) => `${AY_ADLARI[ay] || ay} ${yil}`;
const donemKey = (yil: number, ay: number) => yil * 100 + ay;
const round2 = (n: number) => Math.round(n * 100) / 100;

function useIsNarrow(query = '(max-width: 899px)') {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const apply = () => setNarrow(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [query]);
  return narrow;
}

function initialsOf(ad?: string, soyad?: string, tam?: string) {
  const a = (ad || '').trim();
  const b = (soyad || '').trim();
  if (a || b) return `${a[0] || ''}${b[0] || ''}`.toLocaleUpperCase('tr-TR');
  const parts = (tam || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '—';
  return `${parts[0][0]}${parts[parts.length - 1]?.[0] || ''}`.toLocaleUpperCase('tr-TR');
}

function Money({ value, dash = true, className }: { value: number; dash?: boolean; className?: string }) {
  if (dash && (!value || Math.abs(value) < 0.005)) {
    return <span className={s.numMuted} aria-label="yok">—</span>;
  }
  return <span className={className}>{para.format(value)}</span>;
}

export default function PersonelDetayClient({ personelId, backHref }: { personelId: number; backHref: string }) {
  const { activeKurum, activeSube, activeEgitimYili, loading } = useKurum();
  const navBar = (
    <div className={s.navRow}>
      <Link href={backHref} className={s.backLink}>
        <ArrowLeft size={15} aria-hidden /> Geri
      </Link>
      <div className={s.navLinks}>
        <Link href={`${SOZLESMELER_URL}/puantaj`} className={s.quickLink}>
          <Wallet size={14} aria-hidden /> Maaş Bordrosu
        </Link>
        <Link href={`/personel/${personelId}`} className={s.quickLink}>
          <UserCheck size={14} aria-hidden /> Personel Kartı <ArrowUpRight size={13} aria-hidden />
        </Link>
      </div>
    </div>
  );

  if (loading) {
    return (
      <div className={s.page}>
        {navBar}
        <PageLoadingCard label="Personel ödeme geçmişi yükleniyor…" />
      </div>
    );
  }

  const yilLabel = activeEgitimYili
    ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}`
    : null;

  return (
    <OdemeGecmisi
      key={`${personelId}:${activeKurum?.id}:${activeSube?.id}:${activeEgitimYili?.id}`}
      personelId={personelId}
      yilLabel={yilLabel}
      subeAd={activeSube?.ad || ''}
      backHref={backHref}
    />
  );
}

function OdemeGecmisi({
  personelId,
  yilLabel,
  subeAd,
  backHref,
}: {
  personelId: number;
  yilLabel: string | null;
  subeAd: string;
  backHref: string;
}) {
  const narrow = useIsNarrow();
  const [data, setData] = useState<PersonelOdemeGecmisi | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState<'bordro' | 'avans'>('bordro');
  const [period, setPeriod] = useState('all');
  const [status, setStatus] = useState('all');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [exporting, setExporting] = useState<'ozet' | 'detay' | null>(null);
  const [exportError, setExportError] = useState('');
  const [pdf, setPdf] = useState<{ id: number; title: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetchPersonelOdemeGecmisi(personelId, controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return;
        if (response.success && response.data) setData(response.data);
        else setError(response.error || 'Ödeme geçmişi yüklenemedi.');
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('Ödeme geçmişi yüklenemedi.');
      });
    return () => controller.abort();
  }, [personelId, attempt]);

  async function exportHistory(report: 'ozet' | 'detay') {
    setExportError('');
    setExporting(report);
    try {
      const result = await downloadPersonelOdemeGecmisiPdf(personelId, report);
      if (!result.success) setExportError(result.error || 'Ödeme geçmişi PDF indirilemedi.');
    } catch {
      setExportError('Ödeme geçmişi PDF indirilemedi.');
    } finally {
      setExporting(null);
    }
  }

  const periods = useMemo(() => {
    const map = new Map<number, string>();
    for (const h of data?.hakedisler ?? []) map.set(donemKey(h.yil, h.ay), donemLabel(h.ay, h.yil));
    for (const a of data?.avanslar ?? []) map.set(donemKey(a.mahsup_yil, a.mahsup_ay), donemLabel(a.mahsup_ay, a.mahsup_yil));
    return [...map].sort(([a], [b]) => b - a);
  }, [data]);

  const bordrolar = useMemo(() => {
    const list = data?.hakedisler ?? [];
    return list.filter((h) => {
      if (period !== 'all' && Number(period) !== donemKey(h.yil, h.ay)) return false;
      if (status !== 'all' && h.durum !== status) return false;
      return true;
    });
  }, [data, period, status]);

  const gorunenAvanslar = useMemo(() => {
    const list = data?.avanslar ?? [];
    return list.filter((a) => period === 'all' || Number(period) === donemKey(a.mahsup_yil, a.mahsup_ay));
  }, [data, period]);

  const filteredTotals = useMemo(() => {
    let sabit = 0;
    let ders = 0;
    let ek = 0;
    let dusulen = 0;
    let brut = 0;
    let net = 0;
    let odenen = 0;
    let kalan = 0;
    for (const h of bordrolar) {
      sabit = round2(sabit + (h.sabit_maas || 0));
      ders = round2(ders + (h.ders_ucreti_toplam || 0) + (h.ozel_ders_hakedis_toplam || 0));
      ek = round2(ek + (h.prim || 0) + (h.fazla_mesai || 0) + (h.ek_odeme || 0));
      dusulen = round2(dusulen + (h.avans || 0) + (h.kesintiler || 0));
      brut = round2(brut + (h.brut_toplam || 0));
      net = round2(net + (h.net_hakedis || 0));
      if (h.durum === 'ODENDI') odenen = round2(odenen + (h.net_hakedis || 0));
      else if (h.durum !== 'IPTAL' && h.net_hakedis > 0) kalan = round2(kalan + h.net_hakedis);
    }
    return { sabit, ders, ek, dusulen, brut, net, odenen, kalan };
  }, [bordrolar]);

  const primaryContract: PersonelOdemeGecmisiSozlesme | null = useMemo(() => {
    const list = data?.sozlesmeler ?? [];
    return list.find((c) => c.durum === 'AKTIF') ?? list[0] ?? null;
  }, [data]);

  const topNav = (
    <div className={s.navRow}>
      <Link href={backHref} className={s.backLink}>
        <ArrowLeft size={15} aria-hidden /> Geri
      </Link>
      <div className={s.navLinks}>
        {primaryContract && (
          <Link href={`${SOZLESMELER_URL}/${primaryContract.id}`} className={s.quickLink}>
            <FileText size={14} aria-hidden /> Sözleşme {primaryContract.sozlesme_no || `#${primaryContract.id}`}
          </Link>
        )}
        <Link href={`${SOZLESMELER_URL}/puantaj`} className={s.quickLink}>
          <Wallet size={14} aria-hidden /> Maaş Bordrosu
        </Link>
        <Link href={`/personel/${personelId}`} className={s.quickLink}>
          <UserCheck size={14} aria-hidden /> Personel Kartı <ArrowUpRight size={13} aria-hidden />
        </Link>
      </div>
    </div>
  );

  if (!data) {
    return error ? (
      <section className={s.page} aria-labelledby="odeme-gecmisi-baslik">
        {topNav}
        <h1 id="odeme-gecmisi-baslik" className="sr-only">Ödeme Geçmişi</h1>
        <Alert type="error" showIcon message={error} />
        <button
          className={s.btnSoft}
          type="button"
          onClick={() => {
            setError('');
            setAttempt((a) => a + 1);
          }}
        >
          <RefreshCw size={14} aria-hidden /> Tekrar dene
        </button>
      </section>
    ) : (
      <div className={s.page}>
        {topNav}
        <PageLoadingCard label="Personel ödeme geçmişi yükleniyor…" />
      </div>
    );
  }

  const { personel, hakedisler, avanslar, ozet } = data;
  const sozlesmeler = data.sozlesmeler ?? [];
  const sampleRow = hakedisler[0];
  const brans = personel.brans || primaryContract?.brans || sampleRow?.brans || '';
  const gorev = personel.gorev || primaryContract?.gorev || sampleRow?.gorev || '';
  const effectiveIban = personel.iban || sampleRow?.personel_iban || '';
  const effectiveHolder = personel.iban_sahibi || sampleRow?.personel_iban_sahibi || personel.tam_ad;
  const toplamSabit = ozet.toplam_sabit_maas ?? hakedisler.reduce((sum, h) => sum + (h.sabit_maas || 0), 0);
  const toplamDers = ozet.toplam_ders_ucreti ?? hakedisler.reduce((sum, h) => sum + (h.ders_ucreti_toplam || 0), 0);
  const toplamOzel = ozet.toplam_ozel_ders ?? hakedisler.reduce((sum, h) => sum + (h.ozel_ders_hakedis_toplam || 0), 0);
  const toplamEk = ozet.toplam_ek_kazanc ?? hakedisler.reduce((sum, h) => sum + (h.prim || 0) + (h.fazla_mesai || 0) + (h.ek_odeme || 0), 0);
  const toplamKesinti = ozet.toplam_kesinti ?? hakedisler.reduce((sum, h) => sum + (h.kesintiler || 0), 0);
  const toplamDusulen = round2(ozet.toplam_avans + toplamKesinti);
  const kalanAvans = ozet.kalan_avans ?? Math.max(0, round2(ozet.toplam_verilen_avans - ozet.toplam_avans));
  const totalPayable = ozet.toplam_odenen + ozet.toplam_odenecek;
  const paidPct = totalPayable > 0 ? Math.min(100, (ozet.toplam_odenen / totalPayable) * 100) : 0;
  const pendingPct = totalPayable > 0 ? Math.min(100 - paidPct, (ozet.toplam_odenecek / totalPayable) * 100) : 0;
  const filtersActive = period !== 'all' || (tab === 'bordro' && status !== 'all');

  const earningParts = [
    toplamSabit > 0 ? `Maaş ${para.format(toplamSabit)}` : '',
    toplamDers > 0 ? `Ders ${para.format(toplamDers)}` : '',
    toplamOzel > 0 ? `Özel ${para.format(toplamOzel)}` : '',
    toplamEk > 0 ? `Ek ${para.format(toplamEk)}` : '',
  ].filter(Boolean);

  return (
    <section className={s.page} aria-labelledby="odeme-gecmisi-baslik">
      {topNav}

      {/* Kurumsal Beyaz Header */}
      <header className={s.head}>
        <div className={s.identity}>
          <span className={s.avatar} aria-hidden={!personel.fotograf}>
            {personel.fotograf ? (
              <img src={personel.fotograf} alt={personel.tam_ad} />
            ) : (
              initialsOf(personel.ad, personel.soyad, personel.tam_ad)
            )}
          </span>
          <div className={s.titleGroup}>
            <p className={s.eyebrow}>
              {[personel.sube_ad || subeAd || 'Kurum', yilLabel ? `${yilLabel} eğitim yılı` : null]
                .filter(Boolean)
                .join(' · ')}
            </p>
            <div className={s.titleRow}>
              <h1 id="odeme-gecmisi-baslik" className={s.title}>Ödeme Geçmişi</h1>
              <span className={s.personBadge}>{personel.tam_ad}</span>
            </div>
            <div className={s.metaPills}>
              {(brans || gorev) && (
                <span className={s.metaPill} data-tone="brand">
                  {[brans, gorev].filter(Boolean).join(' · ')}
                </span>
              )}
              {primaryContract && (
                <span className={s.metaPill}>
                  {primaryContract.sozlesme_turu_display} · {primaryContract.durum_display}
                </span>
              )}
              {effectiveIban ? (
                <BordroIbanLine iban={effectiveIban} sahibi={effectiveHolder} />
              ) : (
                <Link href={`/personel/${personel.id}`} className={s.metaPill} data-tone="warn" style={{ textDecoration: 'none' }}>
                  IBAN eksik · Ekle
                </Link>
              )}
              {personel.aktif_mi === false && (
                <span className={s.metaPill} data-tone="warn">Pasif personel</span>
              )}
            </div>
          </div>
        </div>

        {Boolean(hakedisler.length || avanslar.length) && (
          <div className={s.headActions} role="group" aria-label="Ödeme raporları">
            <button
              type="button"
              className={s.btnSoft}
              disabled={exporting !== null}
              onClick={() => exportHistory('ozet')}
            >
              <Download size={15} aria-hidden />
              {exporting === 'ozet' ? 'Özet hazırlanıyor…' : 'Özet PDF indir'}
            </button>
            <button
              type="button"
              className={s.btnPrimary}
              disabled={exporting !== null}
              onClick={() => exportHistory('detay')}
            >
              <Download size={15} aria-hidden />
              {exporting === 'detay' ? 'Detay hazırlanıyor…' : 'Detaylı PDF indir'}
            </button>
          </div>
        )}
      </header>

      {exportError && <Alert type="error" showIcon message={exportError} />}

      {/* Bilanço Denklemi ve Ödeme Durumu */}
      <section className={s.balance} aria-label="Dönem ödeme bilançosu">
        <div className={s.equation}>
          <div className={s.term}>
            <span className={s.termLabel}>Toplam Hakediş</span>
            <strong className={s.termValue}>{para.format(ozet.toplam_brut)}</strong>
            <span className={s.termSub}>
              {earningParts.length ? earningParts.join(' · ') : `${ozet.toplam_ay} bordro dönemi`}
            </span>
          </div>
          <span className={s.op} aria-hidden>−</span>
          <div className={s.term}>
            <span className={s.termLabel}>Düşülen (Avans &amp; Kes.)</span>
            <strong className={s.termValue} data-tone={toplamDusulen > 0 ? 'neg' : undefined}>
              {toplamDusulen > 0 ? para.format(toplamDusulen) : para.format(0)}
            </strong>
            <span className={s.termSub}>
              Mahsup avans {para.format(ozet.toplam_avans)}
              {toplamKesinti > 0 ? ` · Kesinti ${para.format(toplamKesinti)}` : ''}
            </span>
          </div>
          <span className={s.op} aria-hidden>=</span>
          <div className={`${s.term} ${s.termNet}`}>
            <span className={s.termLabel}>Net Toplam</span>
            <strong className={s.termValue}>{para.format(ozet.toplam_net)}</strong>
            <span className={s.termSub}>
              {ozet.odenen_ay} / {ozet.toplam_ay} dönem ödendi
              {ozet.toplam_ders_saat > 0 ? ` · ${saat.format(ozet.toplam_ders_saat)} ders` : ''}
            </span>
          </div>
          <div className={s.term}>
            <span className={s.termLabel}>Verilen Avans</span>
            <strong className={s.termValue}>{para.format(ozet.toplam_verilen_avans)}</strong>
            <span className={s.termSub}>
              {kalanAvans > 0 ? `Henüz mahsup edilmeyen: ${para.format(kalanAvans)}` : 'Tamamı mahsup planında'}
            </span>
          </div>
        </div>

        <div className={s.settle}>
          <div className={s.settleHead}>
            <span>Ödeme Gerçekleşmesi</span>
            <strong>%{Math.round(paidPct)} ödendi</strong>
          </div>
          <div className={s.settleBar} role="img" aria-label={`Ödenen yüzde ${Math.round(paidPct)}`}>
            <div className={s.settlePaid} style={{ width: `${paidPct}%` }} />
            <div className={s.settlePending} style={{ width: `${pendingPct}%` }} />
          </div>
          <div className={s.settleFoot}>
            <span>Ödenen: <strong>{para.format(ozet.toplam_odenen)}</strong></span>
            <span>Ödenecek: <strong>{para.format(ozet.toplam_odenecek)}</strong></span>
          </div>
        </div>
      </section>

      {/* Sözleşme Bağlantıları */}
      {sozlesmeler.length > 0 && (
        <div className={s.contracts} aria-label="Eğitim yılı sözleşmeleri">
          {sozlesmeler.map((c) => (
            <div key={c.id} className={s.contractCard}>
              <div className={s.contractInfo}>
                <div className={s.contractTitle}>
                  <span>{c.sozlesme_no || `Sözleşme #${c.id}`}</span>
                  <span className={s.metaPill} data-tone={c.durum === 'AKTIF' ? 'good' : undefined}>
                    {DURUM_LABELS[c.durum] || c.durum_display}
                  </span>
                  <span className={s.metaPill}>{c.sozlesme_turu_display}</span>
                </div>
                <span className={s.contractMeta}>
                  {tarihFmt(c.baslangic_tarihi)} – {tarihFmt(c.bitis_tarihi)}
                  {c.net_maas > 0 ? ` · Planlanan maaş ${para.format(c.net_maas)}` : ''}
                  {c.ders_birim_ucret > 0 ? ` · Ders ücreti ${para.format(c.ders_birim_ucret)}` : ''}
                </span>
              </div>
              <Link href={`${SOZLESMELER_URL}/${c.id}`} className={s.contractLink}>
                Sözleşmeye git <ArrowUpRight size={13} aria-hidden />
              </Link>
            </div>
          ))}
        </div>
      )}

      {/* Ana Kayıt Paneli */}
      <section className={s.panel} aria-label="Ödeme kayıtları">
        <div className={s.toolbar}>
          <div className={s.tablist} role="tablist" aria-label="Kayıt türü">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'bordro'}
              className={s.tabBtn}
              onClick={() => setTab('bordro')}
            >
              Bordrolar <span className={s.tabCount}>{hakedisler.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'avans'}
              className={s.tabBtn}
              onClick={() => setTab('avans')}
            >
              Avanslar <span className={s.tabCount}>{avanslar.length}</span>
            </button>
          </div>

          <div className={s.filters}>
            <div className={s.auraWrap}>
              <AuraSelect
                ariaLabel={tab === 'avans' ? 'Mahsup dönemi' : 'Bordro dönemi'}
                size="sm"
                value={period}
                onChange={(val) => setPeriod(val)}
                options={[
                  { value: 'all', label: tab === 'avans' ? 'Tüm mahsup dönemleri' : 'Tüm dönemler' },
                  ...periods.map(([key, label]) => ({ value: String(key), label })),
                ]}
              />
            </div>
            {tab === 'bordro' && (
              <div className={s.auraWrap}>
                <AuraSelect
                  ariaLabel="Bordro durumu"
                  size="sm"
                  value={status}
                  onChange={(val) => setStatus(val)}
                  options={[
                    { value: 'all', label: 'Tüm durumlar' },
                    { value: 'ODENDI', label: 'Ödendi' },
                    { value: 'ONAYLANDI', label: 'Onaylandı' },
                    { value: 'HESAPLANDI', label: 'Hesaplandı' },
                  ]}
                />
              </div>
            )}
            {filtersActive && (
              <button
                type="button"
                className={s.clearBtn}
                onClick={() => {
                  setPeriod('all');
                  setStatus('all');
                }}
              >
                Filtreleri sıfırla
              </button>
            )}
          </div>
        </div>

        {tab === 'bordro' ? (
          bordrolar.length === 0 ? (
            <div className={s.empty}>
              <FileText size={26} aria-hidden />
              <h2>{hakedisler.length ? 'Filtreye uygun bordro yok' : 'Bu eğitim yılında bordro kaydı yok'}</h2>
              <p>
                {hakedisler.length
                  ? 'Seçili dönem veya durum filtresini temizleyerek tüm bordroları görüntüleyebilirsiniz.'
                  : 'Bordrolar oluşturulduğunda bu personelin tüm aylık dökümleri burada görünür.'}
              </p>
              {filtersActive && (
                <button type="button" className={s.btnSoft} onClick={() => { setPeriod('all'); setStatus('all'); }}>
                  Filtreleri temizle
                </button>
              )}
            </div>
          ) : narrow ? (
            <div className={s.cards}>
              {bordrolar.map((h) => {
                const isOpen = expandedId === h.id;
                const dersVeOzel = round2((h.ders_ucreti_toplam || 0) + (h.ozel_ders_hakedis_toplam || 0));
                const dusulen = round2((h.avans || 0) + (h.kesintiler || 0));
                const odemeKanali = odemeHesapMetni(h.odeme_hesaplari, h.durum);
                return (
                  <article key={h.id} className={s.mCard}>
                    <div className={s.mCardHead}>
                      <button
                        type="button"
                        className={s.mCardPeriodBtn}
                        aria-expanded={isOpen}
                        aria-controls={`bordro-dokum-${h.id}`}
                        onClick={() => setExpandedId(isOpen ? null : h.id)}
                      >
                        <strong>{donemLabel(h.ay, h.yil)}</strong>
                        <small>
                          {h.odeme_tarihi ? `Ödeme · ${tarihFmt(h.odeme_tarihi)}` : 'Ödeme bekliyor'}
                          {odemeKanali !== '—' ? ` · ${odemeKanali.replace(/\n/g, ', ')}` : ''}
                        </small>
                      </button>
                      <span className={s.statusPill} data-status={h.durum}>{h.durum_display}</span>
                    </div>

                    <div className={s.mCardMoney}>
                      <div className={s.mCardNet}>
                        <span>Net ödeme</span>
                        <strong>{para.format(h.net_hakedis)}</strong>
                      </div>
                      <div className={s.mCardPair}>
                        <span>Brüt <b>{para.format(h.brut_toplam)}</b></span>
                        {dersVeOzel > 0 && <span>Ders/Özel <b>{para.format(dersVeOzel)}</b></span>}
                        {dusulen > 0 && <span>Düşülen <b>−{para.format(dusulen)}</b></span>}
                      </div>
                    </div>

                    <div className={s.mCardActions}>
                      <button
                        type="button"
                        className={s.btnGhost}
                        aria-expanded={isOpen}
                        aria-controls={`bordro-dokum-${h.id}`}
                        onClick={() => setExpandedId(isOpen ? null : h.id)}
                      >
                        <ChevronRight size={14} aria-hidden /> {isOpen ? 'Dökümü gizle' : 'Kalemleri gör'}
                      </button>
                      <button
                        type="button"
                        className={s.btnSoft}
                        onClick={() => setPdf({ id: h.id, title: donemLabel(h.ay, h.yil) })}
                      >
                        <Eye size={14} aria-hidden /> Bordro PDF
                      </button>
                    </div>

                    {isOpen && (
                      <div className={s.mCardDetail} id={`bordro-dokum-${h.id}`}>
                        <BordroDokum h={h} />
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className={s.tableWrap}>
              <table className={s.table}>
                <caption className="sr-only">{personel.tam_ad} aylık ödeme geçmişi tablosu</caption>
                <thead>
                  <tr>
                    <th scope="col">Dönem</th>
                    <th scope="col" className={s.num}>Sabit maaş</th>
                    <th scope="col" className={s.num}>Ders · Özel</th>
                    <th scope="col" className={s.num}>Ek · Prim</th>
                    <th scope="col" className={s.num}>Avans · Kes.</th>
                    <th scope="col" className={s.num}>Brüt</th>
                    <th scope="col" className={s.num}>Net ödeme</th>
                    <th scope="col">Ödeme kanalı</th>
                    <th scope="col">Durum</th>
                    <th scope="col" className={s.num}>İşlem</th>
                  </tr>
                </thead>
                <tbody>
                  {bordrolar.map((h) => {
                    const isOpen = expandedId === h.id;
                    const dersVeOzel = round2((h.ders_ucreti_toplam || 0) + (h.ozel_ders_hakedis_toplam || 0));
                    const ek = round2((h.prim || 0) + (h.fazla_mesai || 0) + (h.ek_odeme || 0));
                    const dusulen = round2((h.avans || 0) + (h.kesintiler || 0));
                    const hesapMetni = odemeHesapMetni(h.odeme_hesaplari, h.durum);
                    return (
                      <React.Fragment key={h.id}>
                        <tr className={s.ledgerRow} data-open={isOpen || undefined}>
                          <th scope="row">
                            <div className={s.periodCell}>
                              <button
                                type="button"
                                className={s.periodBtn}
                                aria-expanded={isOpen}
                                aria-controls={isOpen ? `bordro-dokum-${h.id}` : undefined}
                                onClick={() => setExpandedId(isOpen ? null : h.id)}
                              >
                                <ChevronRight size={14} className={s.expandChevron} aria-hidden />
                                <span>{donemLabel(h.ay, h.yil)}</span>
                              </button>
                              {h.odeme_tarihi && (
                                <span className={s.periodSub}>Ödeme · {tarihFmt(h.odeme_tarihi)}</span>
                              )}
                            </div>
                          </th>
                          <td className={s.num}><Money value={h.sabit_maas || 0} /></td>
                          <td className={s.num}>
                            <Money value={dersVeOzel} />
                            {(h.toplam_ders_saati > 0 || (h.ozel_ders_adet || 0) > 0) && (
                              <div className={s.periodSub} style={{ paddingLeft: 0 }}>
                                {h.toplam_ders_saati > 0 ? `${saat.format(h.toplam_ders_saati)} ders` : ''}
                                {h.toplam_ders_saati > 0 && (h.ozel_ders_adet || 0) > 0 ? ' + ' : ''}
                                {(h.ozel_ders_adet || 0) > 0 ? `${h.ozel_ders_adet} özel` : ''}
                              </div>
                            )}
                          </td>
                          <td className={s.num}><Money value={ek} /></td>
                          <td className={s.num}>
                            {dusulen > 0 ? <span className={s.numNeg}>−{para.format(dusulen)}</span> : <span className={s.numMuted}>—</span>}
                          </td>
                          <td className={s.num}><Money value={h.brut_toplam || 0} dash={false} /></td>
                          <td className={s.num}><Money value={h.net_hakedis} dash={false} className={s.numNet} /></td>
                          <td>
                            <div className={s.channelCell}>
                              {hesapMetni !== '—' ? (
                                <span className="whitespace-pre-line">{hesapMetni}</span>
                              ) : (
                                <span className={s.numMuted}>—</span>
                              )}
                            </div>
                          </td>
                          <td>
                            <span className={s.statusPill} data-status={h.durum}>
                              {h.durum === 'ODENDI' && <CheckCircle2 size={12} aria-hidden />}
                              {h.durum_display}
                            </span>
                          </td>
                          <td className={s.num}>
                            <button
                              type="button"
                              className={s.btnGhost}
                              style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                              onClick={() => setPdf({ id: h.id, title: donemLabel(h.ay, h.yil) })}
                            >
                              <Eye size={13} aria-hidden /> Bordro PDF
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className={s.detailRow}>
                            <td colSpan={10}>
                              <div className={s.detailBox} id={`bordro-dokum-${h.id}`}>
                                <BordroDokum h={h} />
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">Toplam ({bordrolar.length} dönem)</th>
                    <td className={s.num}>{para.format(filteredTotals.sabit)}</td>
                    <td className={s.num}>{para.format(filteredTotals.ders)}</td>
                    <td className={s.num}>{para.format(filteredTotals.ek)}</td>
                    <td className={s.num}>
                      {filteredTotals.dusulen > 0 ? <span className={s.numNeg}>−{para.format(filteredTotals.dusulen)}</span> : '—'}
                    </td>
                    <td className={s.num}>{para.format(filteredTotals.brut)}</td>
                    <td className={s.num}><span className={s.numNet}>{para.format(filteredTotals.net)}</span></td>
                    <td colSpan={3} className="text-xs font-medium" style={{ color: 'var(--ph-ink-3)' }}>
                      Ödenen {para.format(filteredTotals.odenen)} · Kalan {para.format(filteredTotals.kalan)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )
        ) : (
          <>
            {gorunenAvanslar.length === 0 ? (
              <div className={s.empty}>
                <Landmark size={26} aria-hidden />
                <h2>{avanslar.length ? 'Seçili mahsup döneminde avans yok' : 'Bu eğitim yılında avans kaydı yok'}</h2>
                <p>Personele verilen avanslar ve hangi ayın bordrosundan düşüldüğü burada listelenir.</p>
                {filtersActive && (
                  <button type="button" className={s.btnSoft} onClick={() => setPeriod('all')}>
                    Dönem filtresini temizle
                  </button>
                )}
              </div>
            ) : narrow ? (
              <div className={s.cards}>
                {gorunenAvanslar.map((a) => (
                  <AvansMobileCard key={a.id} a={a} />
                ))}
              </div>
            ) : (
              <div className={s.tableWrap}>
                <table className={s.table} style={{ minWidth: 640 }}>
                  <caption className="sr-only">{personel.tam_ad} avans kayıtları tablosu</caption>
                  <thead>
                    <tr>
                      <th scope="col">Veriliş tarihi</th>
                      <th scope="col">Mahsup dönemi</th>
                      <th scope="col">Mahsup durumu</th>
                      <th scope="col">Açıklama</th>
                      <th scope="col" className={s.num}>Tutar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gorunenAvanslar.map((a) => (
                      <tr key={a.id} className={s.ledgerRow}>
                        <td><strong>{tarihFmt(a.tarih)}</strong></td>
                        <td>Mahsup dönemi · {donemLabel(a.mahsup_ay, a.mahsup_yil)}</td>
                        <td>
                          <span className={s.statusPill} data-status={a.mahsup_durum || 'BEKLIYOR'}>
                            {a.mahsup_durum_display || 'Planlandı'}
                          </span>
                        </td>
                        <td style={{ color: 'var(--ph-ink-2)' }}>{a.aciklama || 'Avans ödemesi'}</td>
                        <td className={s.num}><strong className={s.numNet}>{para.format(a.tutar)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row" colSpan={4}>Toplam ({gorunenAvanslar.length} avans kaydı)</th>
                      <td className={s.num}>
                        <span className={s.numNet}>
                          {para.format(gorunenAvanslar.reduce((sum, a) => round2(sum + a.tutar), 0))}
                        </span>
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
            <div className={s.panelFooter}>
              <span style={{ fontSize: 12.5, color: 'var(--ph-ink-3)' }}>
                Yeni avans veya mahsup planı düzenlemek için Maaş Bordrosu ekranını kullanabilirsiniz.
              </span>
              <Link className={s.btnSoft} href={`${SOZLESMELER_URL}/puantaj`}>
                <Wallet size={14} aria-hidden /> Maaş bordrosuna git
              </Link>
            </div>
          </>
        )}
      </section>

      {pdf && (
        <SozlesmePdfPreview
          id={pdf.id}
          title={`${pdf.title} bordrosu`}
          subtitle="A4 bordro belgesi · Vektörel PDF"
          fetcher={fetchBordroPdfTekil}
          onClose={() => setPdf(null)}
        />
      )}
    </section>
  );
}

function AvansMobileCard({ a }: { a: AvansKaydi }) {
  return (
    <article className={s.mCard}>
      <div className={s.mCardHead}>
        <div className={s.mCardPeriodBtn} style={{ cursor: 'default' }}>
          <strong>{tarihFmt(a.tarih)}</strong>
          <small>Mahsup dönemi · {donemLabel(a.mahsup_ay, a.mahsup_yil)}</small>
        </div>
        <span className={s.statusPill} data-status={a.mahsup_durum || 'BEKLIYOR'}>
          {a.mahsup_durum_display || 'Planlandı'}
        </span>
      </div>
      <div className={s.mCardMoney}>
        <div className={s.mCardNet}>
          <span>Avans tutarı</span>
          <strong>{para.format(a.tutar)}</strong>
        </div>
        <div className={s.mCardPair}>
          <span>{a.aciklama || 'Avans ödemesi'}</span>
        </div>
      </div>
    </article>
  );
}

function BordroDokum({ h }: { h: Hakedis }) {
  const earnings: [string, number][] = [
    ['Sabit maaş', h.sabit_maas || 0],
    ['Ders ücreti', h.ders_ucreti_toplam || 0],
    ['Özel ders', h.ozel_ders_hakedis_toplam || 0],
    ['Prim', h.prim || 0],
    ['Fazla mesai', h.fazla_mesai || 0],
    ['Ek ödeme', h.ek_odeme || 0],
  ];
  const deductions: [string, number][] = [
    ['Avans mahsubu', h.avans || 0],
    ['Diğer kesintiler', h.kesintiler || 0],
  ];
  const payment = odemeHesapMetni(h.odeme_hesaplari, h.durum);

  return (
    <>
      <div className={s.detailGrid}>
        <Breakdown title="Kazanç kalemleri" rows={earnings} empty="Kazanç kaydı yok.">
          {(h.toplam_ders_saati > 0 || (h.ozel_ders_adet || 0) > 0) && (
            <p className={s.detailNote}>
              {h.toplam_ders_saati > 0 && `${saat.format(h.toplam_ders_saati)} ders${h.ders_basi_ucret > 0 ? ` × ${para.format(h.ders_basi_ucret)}` : ''}`}
              {h.toplam_ders_saati > 0 && (h.ozel_ders_adet || 0) > 0 ? ' · ' : ''}
              {(h.ozel_ders_adet || 0) > 0 && `${h.ozel_ders_adet} özel ders`}
            </p>
          )}
        </Breakdown>
        <Breakdown title="Düşülenler" rows={deductions} empty="Avans veya kesinti yok." />
        <section className={s.detailCard}>
          <h3>Ödeme ve notlar</h3>
          <dl>
            <div>
              <dt>Durum</dt>
              <dd>{h.durum_display}</dd>
            </div>
            <div>
              <dt>Ödeme tarihi</dt>
              <dd>{tarihFmt(h.odeme_tarihi)}</dd>
            </div>
            <div>
              <dt>Brüt toplam</dt>
              <dd>{para.format(h.brut_toplam || 0)}</dd>
            </div>
          </dl>
          {payment !== '—' && <p className={s.detailNote}>{payment}</p>}
          {h.notlar && <p className={s.detailNote}>{h.notlar}</p>}
        </section>
      </div>
      <div className={s.detailFooter}>
        <div className={s.detailNet}>
          <small>Net ödenecek</small>
          <strong>{para.format(h.net_hakedis)}</strong>
        </div>
        <div className={s.detailActions}>
          <Link href={`${SOZLESMELER_URL}/puantaj?yil=${h.yil}&ay=${h.ay}`} className={s.btnGhost}>
            Dönem bordrosuna git <ArrowUpRight size={13} aria-hidden />
          </Link>
        </div>
      </div>
    </>
  );
}

function Breakdown({ title, rows, empty, children }: {
  title: string; rows: [string, number][]; empty: string; children?: ReactNode;
}) {
  const nonZero = rows.filter(([, value]) => value !== 0);
  return (
    <section className={s.detailCard}>
      <h3>{title}</h3>
      {nonZero.length ? (
        <dl>{nonZero.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{para.format(value)}</dd></div>)}</dl>
      ) : (
        <p className={s.detailNote}>{empty}</p>
      )}
      {children}
    </section>
  );
}
