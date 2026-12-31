'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, Button, Dropdown } from 'antd';
import type { MenuProps } from 'antd';
import {
  CheckCircleOutlined, CloseCircleOutlined, DeleteOutlined, MoreOutlined, PauseCircleOutlined,
} from '@ant-design/icons';
import {
  AlertTriangle, ArrowUpRight, Calendar, ChevronDown, Clock, CreditCard,
  Download, Eye, FileText, History, Paperclip, Pencil, ShieldCheck, User, Wallet,
} from 'lucide-react';
import '@/app/personel/personel-aura.css';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { useKurum } from '@/lib/contexts/KurumContext';
import { downloadSozlesmePdf, fetchSozlesme } from '../services/api';
import type { MaasPlaniSatiri, Sozlesme, SozlesmeTuru } from '../types';
import { AY_ADLARI, DURUM_LABELS } from '../types';
import {
  calcCalisilanGun, calcToplamCalismaSuresi, fmtAySuresi, fmtTarih, fmtTLDec, GUN_ADLARI,
} from '../lib/contractCalc';
import { BordroIbanLine } from './BordroIbanLine';
import ContractActionDialog, { type ContractAction } from './ContractActionDialog';
import SozlesmePdfPreview from './SozlesmePdfPreview';
import { normalizeTrIban } from './tr-iban';
import styles from './sozlesme-detay.module.css';

const listUrl = '/admin/personel/sozlesmeler';
const isoToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });
const feeLabels: Record<string, string> = {
  SAAT_BASI: 'Ders başı',
  DERS_BASI: 'Ders başı',
  AYLIK_PAKET: 'Aylık paket',
};
const briefTypes: Record<SozlesmeTuru, string> = {
  TAM_ZAMANLI: 'Tam zamanlı',
  KARMA: 'Karma',
  DERS_UCRETLI: 'Ders ücretli',
};
const DAY_SHORT: Record<number, string> = {
  1: 'Pzt', 2: 'Sal', 3: 'Çar', 4: 'Per', 5: 'Cum', 6: 'Cmt', 7: 'Paz',
};

const money = (value: number) => (
  Number.isInteger(value) ? `${value.toLocaleString('tr-TR')} ₺` : fmtTLDec(value)
);

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 1).toLocaleUpperCase('tr-TR');
  return (
    parts[0].slice(0, 1).toLocaleUpperCase('tr-TR') +
    parts[parts.length - 1].slice(0, 1).toLocaleUpperCase('tr-TR')
  );
}

function maskIban(raw?: string): string {
  const compact = normalizeTrIban(raw ?? '');
  if (compact.length < 10) return '';
  return `${compact.slice(0, 4)} •••• •••• •••• ${compact.slice(-4)}`;
}

function duration(hours: number) {
  const minutes = Math.round(hours * 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} saat${m ? ` ${m} dk` : ''}` : m ? `${m} dk` : '0 saat';
}

function monthLabel(date: string) {
  return `${AY_ADLARI[Number(date.slice(5, 7))]} ${date.slice(0, 4)}`;
}

function calcProgress(startIso: string, endIso: string, todayIso: string) {
  if (!startIso || !endIso) {
    return { pct: 0, remaining: null as number | null, isExpired: false, endsSoon: false, state: 'muted' as const };
  }
  const total = Math.max(1, calcCalisilanGun(startIso, endIso));
  const remaining = calcCalisilanGun(todayIso, endIso) - 1;
  const isExpired = endIso < todayIso;
  const endsSoon = !isExpired && remaining >= 0 && remaining <= 30;
  const elapsed = total - Math.max(0, remaining);
  const pct = isExpired ? 100 : Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)));
  return {
    pct,
    remaining,
    isExpired,
    endsSoon,
    state: isExpired ? 'expired' as const : endsSoon ? 'warn' as const : 'normal' as const,
  };
}

function getPlanWarnings(plan: MaasPlaniSatiri[], start: string, end: string) {
  if (!plan.length) return [];
  const warnings = new Set<string>();
  let previousEnd = '';
  for (const row of plan) {
    if ((start && row.baslangic_tarihi < start) || (end && row.bitis_tarihi > end)) {
      warnings.add('Plan sözleşme tarihleri dışına taşıyor.');
    }
    if (previousEnd && row.baslangic_tarihi <= previousEnd) warnings.add('Planda çakışan dönemler var.');
    if (previousEnd && calcCalisilanGun(previousEnd, row.baslangic_tarihi) > 2) {
      warnings.add('Plan dönemleri arasında tarih boşluğu var.');
    }
    previousEnd = row.bitis_tarihi > previousEnd ? row.bitis_tarihi : previousEnd;
  }
  if ((start && plan[0].baslangic_tarihi > start) || (end && previousEnd < end)) {
    warnings.add('Plan, sözleşmenin başlangıç veya bitiş tarihini tam kapsamıyor.');
  }
  return [...warnings];
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.fieldRow}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export default function SozlesmeDetayClient({
  sozlesmeId,
  activationPending,
}: {
  sozlesmeId: number;
  activationPending?: boolean;
}) {
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  if (!initialized) return <PageLoadingCard label="Sözleşme detayı yükleniyor…" />;
  return (
    <ContractDetails
      key={`${sozlesmeId}:${activeKurum?.id}:${activeSube?.id}:${activeEgitimYili?.id}`}
      id={sozlesmeId}
      activationPending={activationPending}
    />
  );
}

function ContractDetails({ id, activationPending }: { id: number; activationPending?: boolean }) {
  const router = useRouter();
  const [contract, setContract] = useState<Sozlesme | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [preview, setPreview] = useState(false);
  const [action, setAction] = useState<ContractAction | null>(null);

  useEffect(() => {
    const request = new AbortController();
    fetchSozlesme(id, request.signal)
      .then((result) => {
        if (request.signal.aborted) return;
        if (result.success && result.data) setContract(result.data);
        else setError(result.error || 'Sözleşme yüklenemedi.');
      })
      .catch(() => { if (!request.signal.aborted) setError('Sözleşme yüklenemedi.'); });
    return () => request.abort();
  }, [id, attempt]);

  async function download() {
    setPdfError('');
    setDownloading(true);
    try {
      const result = await downloadSozlesmePdf(id);
      if (!result.success) setPdfError(result.error || 'PDF indirilemedi.');
    } catch {
      setPdfError('PDF indirilemedi.');
    } finally {
      setDownloading(false);
    }
  }

  if (!contract) {
    return (
      <div className={`${styles.page} prs-page`}>
        <Link href={listUrl} className={styles.backLink}>← Sözleşmeler</Link>
        {error ? (
          <Alert
            type="error"
            showIcon
            message={error}
            action={<Button onClick={() => { setError(''); setAttempt((n) => n + 1); }}>Tekrar dene</Button>}
          />
        ) : (
          <PageLoadingCard label="Sözleşme detayı yükleniyor…" />
        )}
      </div>
    );
  }

  const s = contract;
  const today = isoToday.format(new Date());
  const plan = [...(s.maas_plani ?? [])].sort(
    (a, b) => a.baslangic_tarihi.localeCompare(b.baslangic_tarihi) || a.sira_no - b.sira_no,
  );
  const planTotal = s.ozet?.toplam_maas ?? plan.reduce((sum, row) => sum + row.maas, 0);
  const planDays = plan.reduce((sum, row) => sum + row.calisilan_gun, 0);
  const months = s.ozet?.toplam_calisma_suresi_ay ?? calcToplamCalismaSuresi(plan, s.baslangic_tarihi, s.bitis_tarihi);
  const days = calcCalisilanGun(s.baslangic_tarihi, s.bitis_tarihi);
  const progress = calcProgress(s.baslangic_tarihi, s.bitis_tarihi, today);
  const barState = s.durum === 'AKTIF' ? progress.state : 'muted';
  const usesSalary = s.sozlesme_turu !== 'DERS_UCRETLI';
  const usesLesson = s.ders_ucreti_aktif || s.sozlesme_turu !== 'TAM_ZAMANLI' || s.ders_ucretleri.length > 0;
  const hasGeneralFee = s.ders_birim_ucret != null && s.ders_birim_ucret > 0;
  const variations = new Set(plan.map((item) => item.maas)).size > 1;
  const planWarnings = usesSalary ? getPlanWarnings(plan, s.baslangic_tarihi, s.bitis_tarihi) : [];
  const docTitle = s.belge_basligi || (s.is_ogretmen ? 'Öğretmen İş Sözleşmesi' : 'Personel İş Sözleşmesi');
  const subtitle = [s.brans_snapshot, s.gorev_snapshot, s.sozlesme_no, docTitle].filter(Boolean).join(' · ');
  const avgSalary = plan.length > 0 ? planTotal / plan.length : s.net_maas;
  const maskedIban = maskIban(s.personel_iban);
  const ibanHolder = [s.personel_iban_ad, s.personel_iban_soyad].filter(Boolean).join(' ') || s.personel_ad;
  const historyHref = `${listUrl}/personel-detay/${s.personel_id}?sozlesme=${s.id}`;
  const hasCostBreakdown = Boolean(
    usesSalary && s.ozet && (
      s.ozet.gunluk_ucret > 0 || s.ozet.tahmini_aylik_maliyet > 0
    ),
  );
  const maxPlanAmount = Math.max(1, ...plan.map((row) => row.maas));
  const safeDosyaHref = s.sozlesme_dosya && (s.sozlesme_dosya.startsWith('/') || /^https?:\/\//i.test(s.sozlesme_dosya))
    ? s.sozlesme_dosya
    : null;

  const canActivate = ['TASLAK', 'PASIF', 'ASKIDA'].includes(s.durum);
  const canTerminate = canActivate || s.durum === 'AKTIF';
  const moreMenu: MenuProps = {
    items: [
      { key: 'history', icon: <History size={14} />, label: 'Ödeme geçmişi' },
      { key: 'person', icon: <User size={14} />, label: 'Personel kartına git' },
      { type: 'divider' },
      ...(canActivate ? [{ key: 'activate', icon: <CheckCircleOutlined />, label: 'Aktifleştir' }] : []),
      ...(s.durum === 'AKTIF' ? [{ key: 'pause', icon: <PauseCircleOutlined />, label: 'Pasife al' }] : []),
      ...(canTerminate ? [{ key: 'terminate', icon: <CloseCircleOutlined />, label: 'Feshet', danger: true }] : []),
      { key: 'delete', icon: <DeleteOutlined />, label: 'Sil', danger: true },
    ],
    onClick: ({ key }) => {
      if (key === 'history') router.push(historyHref);
      if (key === 'person') router.push(`/personel/${s.personel_id}`);
      if (key === 'activate' || key === 'pause' || key === 'terminate' || key === 'delete') {
        setAction({
          item: {
            id: s.id,
            personel_ad: s.personel_ad,
            sozlesme_no: s.sozlesme_no,
            baslangic_tarihi: s.baslangic_tarihi,
            bitis_tarihi: s.bitis_tarihi,
          },
          type: key,
        });
      }
    },
  };

  return (
    <div className={`${styles.page} prs-page`}>
      {/* ── Tek Kart Aura Soft Glass Header ── */}
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroLeft}>
            <span className={styles.avatar} data-type={s.sozlesme_turu} aria-hidden="true">
              {s.personel_foto ? <img src={s.personel_foto} alt="" /> : getInitials(s.personel_ad)}
            </span>
            <div className={styles.heroText}>
              <nav className={styles.crumbs} aria-label="Sayfa yolu">
                <Link href="/dashboard">Ana Sayfa</Link>
                <span aria-hidden="true">/</span>
                <Link href="/personel">Personel</Link>
                <span aria-hidden="true">/</span>
                <Link href={listUrl}>Sözleşmeler</Link>
                <span aria-hidden="true">/</span>
                <span>{s.sozlesme_no || `#${s.id}`}</span>
              </nav>
              <h1 className={styles.title}>{s.personel_ad}</h1>
              {subtitle && <p className={styles.subtitle}>{subtitle}</p>}
            </div>
          </div>

          <div className={styles.heroActions}>
            <div className={styles.secondaryActions}>
              <button type="button" className={styles.ghostBtn} onClick={() => setPreview(true)}>
                <Eye size={15} aria-hidden="true" />
                <span>PDF önizle</span>
              </button>
              <button
                type="button"
                className={styles.ghostBtn}
                disabled={downloading}
                onClick={download}
              >
                <Download size={15} aria-hidden="true" />
                <span>{downloading ? 'İndiriliyor…' : 'PDF indir'}</span>
              </button>
              <Dropdown menu={moreMenu} trigger={['click']} placement="bottomRight">
                <Button
                  className={styles.moreBtn}
                  icon={<MoreOutlined />}
                  aria-label="Diğer sözleşme işlemleri"
                />
              </Dropdown>
            </div>
            <Link href={`${listUrl}/${s.id}/duzenle`} className={styles.primaryBtn}>
              <Pencil size={15} aria-hidden="true" />
              <span>Düzenle</span>
            </Link>
          </div>
        </div>

        {/* Alt özet şeridi (masaüstünde tek sıra pill, mobilde Bento ızgarası) */}
        <div className={styles.heroPills} role="group" aria-label="Sözleşme özeti">
          <div className={styles.pillGroup}>
            <span className={styles.heroPill} data-status={s.durum}>
              <span className={styles.pillVal}>{DURUM_LABELS[s.durum] || s.durum_display}</span>
              <span className={`${styles.pillLbl} ${styles.mobileOnlyLbl}`}>durum</span>
            </span>
            <span className={styles.heroPill}>
              <span className={styles.pillTop}>
                <span className={styles.typeDot} data-type={s.sozlesme_turu} aria-hidden="true" />
                <strong>{briefTypes[s.sozlesme_turu]}</strong>
              </span>
              <span className={`${styles.pillLbl} ${styles.mobileOnlyLbl}`}>tür</span>
            </span>
            <span className={styles.heroPill} title={days > 0 ? `${days} takvim günü` : undefined}>
              <span className={styles.pillTop}>
                <Calendar size={13} aria-hidden="true" />
                <strong>{months > 0 ? fmtAySuresi(months) : '—'}</strong>
              </span>
              <span className={`${styles.pillLbl} ${styles.mobileOnlyLbl}`}>{days > 0 ? `${days} gün` : 'süre'}</span>
            </span>
          </div>

          {(usesSalary || (usesLesson && hasGeneralFee)) && (
            <div className={styles.pillMoneyRow}>
              {usesSalary && (
                <>
                  <span className={styles.heroPill} data-tone="blue">
                    <span className={styles.pillTop}>
                      <Wallet size={13} aria-hidden="true" />
                      <strong>{plan.length ? money(planTotal) : '—'}</strong>
                    </span>
                    <span className={styles.pillLbl}>toplam</span>
                  </span>
                  <span className={styles.heroPill} title={variations ? 'Plan dönemi ortalaması' : 'Sabit aylık net ücret'}>
                    <strong>{money(avgSalary)}</strong>
                    <span className={styles.pillLbl}>{variations ? 'ort.' : 'aylık net'}</span>
                  </span>
                </>
              )}
              {usesLesson && hasGeneralFee && (
                <span className={styles.heroPill} data-tone="purple">
                  <strong>{money(s.ders_birim_ucret!)}</strong>
                  <span className={styles.pillLbl}>{feeLabels[s.ders_ucret_tipi || ''] || 'ders ücreti'}</span>
                </span>
              )}
            </div>
          )}

          <div className={styles.pillTail}>
            {s.durum === 'AKTIF' && progress.isExpired && (
              <span className={styles.heroPill} data-tone="danger">
                <AlertTriangle size={13} aria-hidden="true" />
                <strong>Süresi geçti</strong>
              </span>
            )}
            {s.durum === 'AKTIF' && !progress.isExpired && progress.remaining !== null && (
              <span className={styles.heroPill} data-tone={progress.endsSoon ? 'warn' : 'good'}>
                <Clock size={13} aria-hidden="true" />
                <strong>{progress.remaining === 0 ? 'Bugün bitiyor' : `${progress.remaining} gün kaldı`}</strong>
              </span>
            )}
            <Link href={historyHref} className={`${styles.heroPill} ${styles.heroPillLink}`}>
              <History size={13} aria-hidden="true" />
              <span>Ödeme geçmişi</span>
              <ArrowUpRight size={12} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </header>

      {notice && (
        <Alert type={notice.type} showIcon closable onClose={() => setNotice(null)} message={notice.text} />
      )}
      {activationPending && s.durum === 'TASLAK' && (
        <Alert
          type="warning"
          showIcon
          message="Sözleşme taslak olarak kaydedildi. Sağ üstteki işlem menüsünden aktifleştirmeyi yeniden deneyebilirsiniz."
        />
      )}
      {pdfError && <Alert type="error" showIcon closable onClose={() => setPdfError('')} message={pdfError} />}
      {s.durum === 'FESHEDILDI' && (
        <Alert
          type="warning"
          showIcon
          message={`Fesih · ${fmtTarih(s.fesih_tarihi)}`}
          description={s.fesih_sebebi || undefined}
        />
      )}

      {/* ── Ana 2 Sütunlu Akış (%65 Sol Finansal / %35 Sağ Künye & Takvim) ── */}
      <div className={styles.layoutGrid}>
        <div className={styles.mainCol}>
          {usesSalary && (
            <section className={styles.panel} aria-labelledby="maas-plani">
              <div className={styles.sectionHead}>
                <div>
                  <h2 id="maas-plani" className={styles.panelTitle}>Maaş planı</h2>
                  {plan.length > 0 && (
                    <p className={styles.sectionMeta}>
                      {plan.length} dönem · {planDays} plan günü
                    </p>
                  )}
                </div>
                {plan.length > 0 && (
                  <span className={styles.metaChip}>{money(planTotal)}</span>
                )}
              </div>

              {planWarnings.length > 0 && (
                <div className={styles.inlineAlert}>
                  <Alert type="warning" showIcon message={planWarnings.join(' ')} />
                </div>
              )}

              {plan.length ? (
                <ul className={styles.plan}>
                  <li className={styles.planHead} aria-hidden="true">
                    <span>Dönem</span>
                    <span>Tarih aralığı</span>
                    <span>Gün</span>
                    <span>Net ücret</span>
                  </li>
                  {plan.map((row, index) => {
                    const isCurrent = today >= row.baslangic_tarihi && today <= row.bitis_tarihi;
                    const prev = index > 0 ? plan[index - 1].maas : null;
                    const delta = prev !== null && row.maas !== prev ? row.maas - prev : 0;
                    const barW = Math.max(8, Math.round((row.maas / maxPlanAmount) * 100));
                    return (
                      <li
                        key={row.id ?? row.sira_no}
                        className={`${styles.planRow}${isCurrent ? ` ${styles.planRowCurrent}` : ''}`}
                      >
                        <div className={styles.planPeriod}>
                          <strong>{monthLabel(row.baslangic_tarihi)}</strong>
                          {isCurrent && <span className={styles.currentBadge}>Aktif ay</span>}
                        </div>
                        <span className={styles.planDate}>
                          {fmtTarih(row.baslangic_tarihi)} – {fmtTarih(row.bitis_tarihi)}
                        </span>
                        <span className={styles.planDays}>{row.calisilan_gun} gün</span>
                        <div className={styles.planPay}>
                          <div className={styles.planPayTop}>
                            {delta !== 0 && (
                              <span className={styles.deltaBadge} data-dir={delta > 0 ? 'up' : 'down'}>
                                {delta > 0 ? `+${money(delta)}` : money(delta)}
                              </span>
                            )}
                            <strong className={styles.planAmount}>{money(row.maas)}</strong>
                          </div>
                          <div className={styles.planBar} aria-hidden="true">
                            <span style={{ width: `${barW}%` }} />
                          </div>
                        </div>
                        {row.aciklama && <p className={styles.planNote}>{row.aciklama}</p>}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={styles.emptyHint}>Bu sözleşme için maaş planı tanımlanmamış.</p>
              )}
            </section>
          )}

          {usesLesson && (
            <section className={styles.panel} aria-labelledby="ders-ucretleri">
              <div className={styles.sectionHead}>
                <div>
                  <h2 id="ders-ucretleri" className={styles.panelTitle}>Ders ücretleri</h2>
                  <p className={styles.sectionMeta}>
                    {s.ders_ucretleri.length > 0
                      ? `${s.ders_ucretleri.length} branş tarifesi tanımlı`
                      : 'Sözleşmeye bağlı genel ders ücreti'}
                  </p>
                </div>
              </div>

              {s.ders_ucretleri.length > 0 ? (
                <ul className={styles.tariffs}>
                  {s.ders_ucretleri.map((fee, index) => (
                    <li key={fee.id ?? index} className={styles.tariffCard}>
                      <div className={styles.tariffInfo}>
                        <strong>{fee.brans_ad || 'Genel tarife'}</strong>
                        <span className={styles.tariffMeta}>
                          {fee.ucret_tipi_display || feeLabels[fee.ucret_tipi]}
                          {fee.haftalik_saat > 0 && ` · Haftalık ${fee.haftalik_saat} sa`}
                          {(fee.min_saat != null || fee.max_saat != null) && (
                            ` · Aralık: ${fee.min_saat ?? 0}–${fee.max_saat ?? '∞'} sa`
                          )}
                        </span>
                      </div>
                      <strong className={styles.tariffAmount}>{money(fee.birim_ucret)}</strong>
                      {fee.notlar && <p className={styles.tariffNote}>{fee.notlar}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <div className={styles.tariffCard}>
                  <div className={styles.tariffInfo}>
                    <strong>Genel tarife</strong>
                    <span className={styles.tariffMeta}>
                      {feeLabels[s.ders_ucret_tipi || ''] || s.ders_ucret_tipi || 'Ders ücreti'}
                    </span>
                  </div>
                  <strong className={styles.tariffAmount}>
                    {hasGeneralFee ? money(s.ders_birim_ucret!) : 'Tanımlı değil'}
                  </strong>
                </div>
              )}
            </section>
          )}

          {!!s.maddeler?.length && (
            <details className={`${styles.panel} ${styles.clausesPanel}`}>
              <summary className={styles.clausesSummary}>
                <span className={styles.clausesTitle}>
                  <FileText size={16} aria-hidden="true" />
                  <span>Sözleşme maddeleri</span>
                  <span className={styles.countChip}>{s.maddeler.length}</span>
                </span>
                <ChevronDown size={16} className={styles.chevron} aria-hidden="true" />
              </summary>
              <ol className={styles.clauses}>
                {s.maddeler.map((item) => (
                  <li key={item.id ?? item.sira}>{item.metin}</li>
                ))}
              </ol>
            </details>
          )}
        </div>

        <aside className={styles.sideCol}>
          {/* Dönem & Maliyet */}
          <section className={styles.panel} aria-labelledby="sozlesme-bilgileri">
            <h2 id="sozlesme-bilgileri" className={styles.panelTitle}>Sözleşme bilgileri</h2>

            <div className={styles.timelineCard}>
              <div className={styles.timelineDates}>
                <span>{fmtTarih(s.baslangic_tarihi)}</span>
                <span className={styles.timelineArrow} aria-hidden="true">→</span>
                <span>{fmtTarih(s.bitis_tarihi)}</span>
              </div>
              {s.baslangic_tarihi && s.bitis_tarihi && (
                <div className={styles.timelineTrack} aria-hidden="true">
                  <div
                    className={styles.timelineFill}
                    data-state={barState}
                    style={{ width: `${progress.pct}%` }}
                  />
                </div>
              )}
              <div className={styles.timelineFoot}>
                <span>{progress.pct}% tamamlandı</span>
                {s.durum === 'AKTIF' && progress.isExpired && (
                  <span className={styles.toneDanger}>Süresi geçti</span>
                )}
                {s.durum === 'AKTIF' && !progress.isExpired && progress.remaining !== null && (
                  <span className={progress.endsSoon ? styles.toneWarn : ''}>
                    {progress.remaining === 0 ? 'Bugün bitiyor' : `${progress.remaining} gün kaldı`}
                  </span>
                )}
              </div>
            </div>

            <dl className={styles.fields}>
              <Field label="Eğitim yılı">{s.egitim_yili_display}</Field>
              <Field label="Şube">{s.sube_ad || '—'}</Field>
              {s.duzenlenme_tarihi && <Field label="Düzenlenme">{fmtTarih(s.duzenlenme_tarihi)}</Field>}
              {s.sgk_gun > 0 && <Field label="SGK günü">{s.sgk_gun} gün / ay</Field>}
              {s.sozlesme_no && <Field label="Sözleşme no"><span className={styles.mono}>{s.sozlesme_no}</span></Field>}
            </dl>

            {hasCostBreakdown && s.ozet && (
              <div className={styles.costStrip}>
                {s.ozet.gunluk_ucret > 0 && (
                  <div>
                    <span>Günlük</span>
                    <strong>{money(s.ozet.gunluk_ucret)}</strong>
                  </div>
                )}
                {s.ozet.tahmini_aylik_maliyet > 0 && (
                  <div>
                    <span>Tahmini aylık</span>
                    <strong>{money(s.ozet.tahmini_aylik_maliyet)}</strong>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Haftalık Çalışma Düzeni */}
          {usesSalary && (
            <section className={styles.panel} aria-labelledby="calisma-duzeni">
              <div className={styles.sectionHead}>
                <h2 id="calisma-duzeni" className={styles.panelTitle}>Haftalık çalışma düzeni</h2>
                {s.ozet && (
                  <span className={styles.metaChip}>{duration(s.ozet.haftalik_calisma_saati)}</span>
                )}
              </div>
              <dl className={styles.schedule}>
                {Object.entries(GUN_ADLARI).map(([day, name]) => {
                  const dayNum = Number(day);
                  const shift = s.mesai_saatleri?.find((row) => row.gun === dayNum);
                  const markedLeave = Boolean(s.haftalik_izin_gunleri?.includes(dayNum));
                  const shiftActive = Boolean(shift?.aktif);
                  const hasLeaveConflict = shiftActive && markedLeave;
                  const isLeave = (shift && !shift.aktif) || (markedLeave && !shiftActive);
                  return (
                    <div key={day} className={`${styles.schedRow}${isLeave ? ` ${styles.schedLeave}` : ''}`}>
                      <dt>
                        <span className={styles.dayBadge} data-leave={isLeave ? '1' : '0'}>
                          {DAY_SHORT[dayNum] || name.slice(0, 3)}
                        </span>
                        <span className={styles.dayFull}>{name}</span>
                      </dt>
                      <dd>
                        {isLeave ? (
                          <span className={styles.leavePill}>İzin</span>
                        ) : !shift?.baslangic || !shift.bitis ? (
                          <span className={styles.mutedText}>Saat tanımlı değil</span>
                        ) : (
                          <span className={styles.shiftText}>
                            <strong>{shift.baslangic} – {shift.bitis}</strong>
                            {shift.mola_dakika > 0 && <small>{shift.mola_dakika} dk mola</small>}
                            {hasLeaveConflict && <span className={styles.leavePill}>İzin çakışması</span>}
                          </span>
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          )}

          {/* Personel & Ödeme */}
          <section className={styles.panel} aria-labelledby="personel-odeme">
            <h2 id="personel-odeme" className={styles.panelTitle}>Personel & ödeme</h2>
            <dl className={styles.fields}>
              {s.gorev_snapshot && <Field label="Görev">{s.gorev_snapshot}</Field>}
              {s.departman_snapshot && <Field label="Departman">{s.departman_snapshot}</Field>}
              {s.personel_no_snapshot && (
                <Field label="Personel no"><span className={styles.mono}>{s.personel_no_snapshot}</span></Field>
              )}
              {maskedIban && (
                <Field label="IBAN">
                  <div className={styles.ibanCell}>
                    <span className={styles.mono}>{maskedIban}</span>
                    <BordroIbanLine iban={s.personel_iban} sahibi={ibanHolder} />
                  </div>
                </Field>
              )}
            </dl>
            <div className={styles.quickLinks}>
              <Link href={`/personel/${s.personel_id}`} className={styles.quickLink}>
                <User size={14} aria-hidden="true" />
                <span>Personel kartı</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
              <Link href={historyHref} className={styles.quickLink}>
                <CreditCard size={14} aria-hidden="true" />
                <span>Ödeme geçmişi</span>
                <ArrowUpRight size={13} aria-hidden="true" />
              </Link>
            </div>
          </section>

          {/* Notlar & Dosya Eki */}
          {(s.notlar || safeDosyaHref) && (
            <section className={styles.panel} aria-labelledby="notlar-ekler">
              <h2 id="notlar-ekler" className={styles.panelTitle}>Notlar & belgeler</h2>
              {s.notlar && <p className={styles.note}>{s.notlar}</p>}
              {safeDosyaHref && (
                <a
                  href={safeDosyaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={styles.fileLink}
                >
                  <Paperclip size={14} aria-hidden="true" />
                  <span>Yüklenen sözleşme dosyası</span>
                  <ArrowUpRight size={13} aria-hidden="true" />
                </a>
              )}
            </section>
          )}
        </aside>
      </div>

      {s.dogrulama_kodu && (
        <div className={styles.verifyFoot}>
          <ShieldCheck size={14} aria-hidden="true" />
          <span>Doğrulama kodu ·</span>
          <code className={styles.mono}>{s.dogrulama_kodu}</code>
        </div>
      )}

      {preview && <SozlesmePdfPreview id={id} onClose={() => setPreview(false)} />}
      {action && (
        <ContractActionDialog
          action={action}
          today={today}
          onClose={() => setAction(null)}
          onSuccess={(text, noticeType = 'success') => {
            const wasDelete = action.type === 'delete';
            setAction(null);
            if (wasDelete) {
              router.push(listUrl);
              return;
            }
            setNotice({ type: noticeType, text });
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
