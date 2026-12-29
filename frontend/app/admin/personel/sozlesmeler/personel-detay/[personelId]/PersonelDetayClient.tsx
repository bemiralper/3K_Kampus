'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Alert, Modal } from 'antd';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import {
  ArrowLeftOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DownOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileTextOutlined,
  WalletOutlined,
} from '@ant-design/icons';
import { useKurum } from '@/lib/contexts/KurumContext';
import PortalSelect from '@/components/ui/PortalSelect';
import { AY_ADLARI, odemeHesapMetni, type Hakedis, type PersonelOdemeGecmisi } from '../../types';
import { downloadPersonelOdemeGecmisiPdf, fetchBordroPdfTekil, fetchPersonelOdemeGecmisi } from '../../services/api';
import styles from './payment-history.module.css';

const sozlesmelerUrl = '/admin/personel/sozlesmeler';
const para = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const saat = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 4 });
const tarih = (value: string) => value.slice(0, 10).split('-').reverse().join('.');
const donem = (ay: number, yil: number) => `${AY_ADLARI[ay]} ${yil}`;
const donemAnahtari = (yil: number, ay: number) => yil * 100 + ay;

const durumSiniflari = {
  ODENDI: 'bg-emerald-50 text-emerald-800',
  HESAPLANDI: 'bg-sky-50 text-sky-800',
  ONAYLANDI: 'bg-amber-50 text-amber-900',
  IPTAL: 'bg-rose-50 text-rose-800',
};

export default function PersonelDetayClient({ personelId, backHref }: { personelId: number; backHref: string }) {
  const { activeKurum, activeSube, activeEgitimYili, loading } = useKurum();
  const back = <Link href={backHref} className={styles.back}><ArrowLeftOutlined aria-hidden="true" /> Geri</Link>;
  if (loading) return <div className={styles.page}>{back}<PageLoadingCard label="Personel ödeme geçmişi yükleniyor…" /></div>;
  const yil = activeEgitimYili
    ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}`
    : null;

  return (
    <OdemeGecmisi
      key={`${personelId}:${activeKurum?.id}:${activeSube?.id}:${activeEgitimYili?.id}`}
      personelId={personelId}
      yil={yil}
      back={back}
    />
  );
}

function OdemeGecmisi({ personelId, yil, back }: { personelId: number; yil: string | null; back: ReactNode }) {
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
      .catch(() => { if (!controller.signal.aborted) setError('Ödeme geçmişi yüklenemedi.'); });
    return () => controller.abort();
  }, [personelId, attempt]);

  async function exportHistory(report: 'ozet' | 'detay') {
    setExportError('');
    setExporting(report);
    try {
      const result = await downloadPersonelOdemeGecmisiPdf(personelId, report);
      if (!result.success) setExportError(result.error || 'Ödeme geçmişi indirilemedi.');
    } catch {
      setExportError('Ödeme geçmişi indirilemedi.');
    } finally {
      setExporting(null);
    }
  }

  if (!data) {
    return error ? (
      <section className={styles.page}>
        {back}
        <Alert type="error" showIcon message={error} />
        <button className={styles.action} type="button" onClick={() => { setError(''); setAttempt(attempt + 1); }}>
          Tekrar dene
        </button>
      </section>
    ) : <div className={styles.page}>{back}<PageLoadingCard label="Personel ödeme geçmişi yükleniyor…" /></div>;
  }

  const { personel, hakedisler, avanslar, ozet } = data;
  const periods = new Map<number, string>();
  for (const h of hakedisler) periods.set(donemAnahtari(h.yil, h.ay), donem(h.ay, h.yil));
  for (const a of avanslar) periods.set(donemAnahtari(a.mahsup_yil, a.mahsup_ay), donem(a.mahsup_ay, a.mahsup_yil));
  const matchesPeriod = (y: number, m: number) => period === 'all' || Number(period) === donemAnahtari(y, m);
  const bordrolar = hakedisler.filter((h) => matchesPeriod(h.yil, h.ay) && (status === 'all' || h.durum === status));
  const gorunenAvanslar = avanslar.filter((a) => matchesPeriod(a.mahsup_yil, a.mahsup_ay));
  const progress = ozet.toplam_ay ? ozet.odenen_ay / ozet.toplam_ay * 100 : 0;

  return (
    <section className={styles.page} aria-labelledby="odeme-gecmisi-baslik">
      {back}
      <header className={styles.hero}>
        <span className={styles.avatar} aria-hidden="true">{personel.ad[0]}{personel.soyad[0]}</span>
        <div className="min-w-0">
          <h1 id="odeme-gecmisi-baslik" className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Ödeme Geçmişi
          </h1>
          <p className="mt-1 break-words text-sm text-slate-100">{personel.tam_ad}</p>
          {yil && <p className="mt-1 text-xs font-medium text-sky-200">{yil} eğitim yılı</p>}
        </div>
        {Boolean(hakedisler.length || avanslar.length) && (
          <div className={styles.exportActions} role="group" aria-label="Ödeme raporları">
            <button type="button" className={styles.action} disabled={exporting !== null} onClick={() => exportHistory('ozet')}>
              <DownloadOutlined /> {exporting === 'ozet' ? 'Özet hazırlanıyor…' : 'Özet PDF indir'}
            </button>
            <button type="button" className={`${styles.action} ${styles.detailExport}`} disabled={exporting !== null} onClick={() => exportHistory('detay')}>
              <DownloadOutlined /> {exporting === 'detay' ? 'Detay hazırlanıyor…' : 'Detaylı PDF indir'}
            </button>
          </div>
        )}
      </header>
      {exportError && <Alert type="error" showIcon message={exportError} />}

      <div className={styles.stats}>
        <Metric label="Toplam ödenen" value={para.format(ozet.toplam_odenen)} icon={<CheckCircleOutlined />} tone="paid" />
        <Metric label="Ödenecek tutar" value={para.format(ozet.toplam_odenecek)} icon={<ClockCircleOutlined />} tone="pending" />
        <Metric label="Verilen avans" value={para.format(ozet.toplam_verilen_avans)} icon={<WalletOutlined />} />
        <Metric label="Ödenen bordro" value={`${ozet.odenen_ay} / ${ozet.toplam_ay}`} icon={<FileTextOutlined />}>
          <div className={styles.progress} aria-hidden="true"><span style={{ width: `${progress}%` }} /></div>
        </Metric>
      </div>

      <details className={styles.summary}>
        <summary>Dönem özeti <DownOutlined /></summary>
        <dl className={styles.summaryGrid}>
          <div><dt>Toplam brüt</dt><dd>{para.format(ozet.toplam_brut)}</dd></div>
          <div><dt>Toplam net</dt><dd>{para.format(ozet.toplam_net)}</dd></div>
          <div><dt>Mahsup edilen avans</dt><dd>{para.format(ozet.toplam_avans)}</dd></div>
          <div><dt>Toplam ders saati</dt><dd>{saat.format(ozet.toplam_ders_saat)}</dd></div>
        </dl>
      </details>

      <section className={styles.panel} aria-label="Ödeme kayıtları">
        <div className={styles.toolbar}>
          <div className={styles.switcher} role="group" aria-label="Kayıt türü">
            <button type="button" aria-pressed={tab === 'bordro'} onClick={() => setTab('bordro')}>
              Bordrolar <span>{hakedisler.length}</span>
            </button>
            <button type="button" aria-pressed={tab === 'avans'} onClick={() => setTab('avans')}>
              Avanslar <span>{avanslar.length}</span>
            </button>
          </div>
          <div className={styles.filters}>
            <PortalSelect
              ariaLabel={tab === 'avans' ? 'Mahsup dönemi' : 'Bordro dönemi'}
              size="sm"
              value={period}
              onChange={(val) => setPeriod(val)}
              options={[
                { value: 'all', label: tab === 'avans' ? 'Tüm mahsup dönemleri' : 'Tüm dönemler' },
                ...[...periods].sort(([a], [b]) => b - a).map(([key, label]) => ({ value: String(key), label })),
              ]}
            />
            {tab === 'bordro' && (
              <PortalSelect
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
            )}
          </div>
        </div>

        {tab === 'bordro' ? (
          bordrolar.length ? (
            <>
              <div className={`${styles.row} ${styles.columnHead}`} aria-hidden="true">
                <span>Dönem</span><span className={styles.extra}>Brüt</span><span>Net ödeme</span><span>Durum</span><span />
              </div>
              <ul className={styles.list}>
                {bordrolar.map((h) => {
                  const expanded = expandedId === h.id;
                  return (
                    <li key={h.id}>
                      <button
                        type="button"
                        className={styles.row}
                        aria-expanded={expanded}
                        aria-controls={expanded ? `bordro-dokum-${h.id}` : undefined}
                        onClick={() => setExpandedId(expanded ? null : h.id)}
                      >
                        <span className={styles.period}>
                          <strong>{donem(h.ay, h.yil)}</strong>
                          {h.odeme_tarihi && <small>Ödeme · {tarih(h.odeme_tarihi)}</small>}
                        </span>
                        <span className={styles.extra}><span className="sr-only">Brüt </span>{para.format(h.brut_toplam)}</span>
                        <strong className={styles.net}><span className="sr-only">Net ödeme </span>{para.format(h.net_hakedis)}</strong>
                        <span className={styles.status}><span className={durumSiniflari[h.durum]}>{h.durum_display}</span></span>
                        <DownOutlined className={styles.chevron} />
                      </button>
                      {expanded && (
                        <BordroDokum h={h} onPdf={() => setPdf({ id: h.id, title: donem(h.ay, h.yil) })} />
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : <p className={styles.empty}>{hakedisler.length ? 'Filtrelere uygun bordro bulunamadı.' : 'Bu eğitim yılında bordro kaydı yok.'}</p>
        ) : (
          <>
            {gorunenAvanslar.length ? (
              <ul className={styles.list}>
                {gorunenAvanslar.map((a) => (
                  <li className={styles.advance} key={a.id}>
                    <div>
                      <strong>{tarih(a.tarih)}</strong>
                      <p>{a.aciklama || 'Avans ödemesi'}</p>
                      <small>Mahsup dönemi · {donem(a.mahsup_ay, a.mahsup_yil)}</small>
                    </div>
                    <strong className={styles.net}>{para.format(a.tutar)}</strong>
                  </li>
                ))}
              </ul>
            ) : <p className={styles.empty}>{avanslar.length ? 'Seçili mahsup döneminde avans kaydı yok.' : 'Bu eğitim yılında avans kaydı yok.'}</p>}
            <div className={styles.panelFooter}>
              <Link className={styles.action} href={`${sozlesmelerUrl}/puantaj`}>Maaş bordrosuna git</Link>
            </div>
          </>
        )}
      </section>

      {pdf && <PdfPreview id={pdf.id} title={pdf.title} onClose={() => setPdf(null)} />}
    </section>
  );
}

function Metric({ label, value, icon, tone, children }: {
  label: string; value: string; icon: ReactNode; tone?: 'paid' | 'pending'; children?: ReactNode;
}) {
  return (
    <div className={styles.metric}>
      <span className={styles.metricIcon} data-tone={tone} aria-hidden="true">{icon}</span>
      <div className={styles.metricLabel}>{label}</div>
      <strong className={styles.metricValue}>{value}</strong>
      {children}
    </div>
  );
}

function BordroDokum({ h, onPdf }: { h: Hakedis; onPdf: () => void }) {
  const earnings: [string, number][] = [
    ['Sabit maaş', h.sabit_maas],
    ['Ders ücreti', h.ders_ucreti_toplam],
    ['Özel ders', h.ozel_ders_hakedis_toplam ?? 0],
    ['Prim', h.prim],
    ['Fazla mesai', h.fazla_mesai],
    ['Ek ödeme', h.ek_odeme],
  ];
  const deductions: [string, number][] = [['Avans mahsubu', h.avans], ['Diğer kesintiler', h.kesintiler]];
  const payment = odemeHesapMetni(h.odeme_hesaplari, h.durum);

  return (
    <div className={styles.details} id={`bordro-dokum-${h.id}`}>
      <div className={styles.detailGrid}>
        <Breakdown title="Kazançlar" rows={earnings} empty="Kazanç kaydı yok.">
          {h.toplam_ders_saati > 0 && (
            <p>{saat.format(h.toplam_ders_saati)} saat{h.ders_basi_ucret > 0 && ` · ${para.format(h.ders_basi_ucret)} / saat`}</p>
          )}
        </Breakdown>
        <Breakdown title="Kesintiler" rows={deductions} empty="Kesinti kaydı yok." />
        <section className={styles.detailCard}>
          <h3>Ödeme bilgileri</h3>
          <p>{h.odeme_tarihi ? tarih(h.odeme_tarihi) : h.durum_display}</p>
          {payment !== '—' && <p className="whitespace-pre-line">{payment}</p>}
          {h.notlar && <p className="whitespace-pre-wrap">{h.notlar}</p>}
        </section>
      </div>
      <div className={styles.detailFooter}>
        <div><small>Net ödeme</small><strong>{para.format(h.net_hakedis)}</strong></div>
        <button className={styles.action} type="button" onClick={onPdf}><EyeOutlined /> Bordro PDF</button>
      </div>
    </div>
  );
}

function Breakdown({ title, rows, empty, children }: {
  title: string; rows: [string, number][]; empty: string; children?: ReactNode;
}) {
  const nonZero = rows.filter(([, value]) => value !== 0);
  return (
    <section className={styles.detailCard}>
      <h3>{title}</h3>
      {nonZero.length ? (
        <dl>{nonZero.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{para.format(value)}</dd></div>)}</dl>
      ) : <p>{empty}</p>}
      {children}
    </section>
  );
}

function PdfPreview({ id, title, onClose }: { id: number; title: string; onClose: () => void }) {
  const [file, setFile] = useState<{ url: string; filename: string } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    fetchBordroPdfTekil(id, controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      if (!result.blob) {
        setError(result.error || 'PDF oluşturulamadı.');
        return;
      }
      url = URL.createObjectURL(result.blob);
      setFile({ url, filename: result.filename });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);

  return (
    <Modal
      open
      onCancel={onClose}
      title={`${title} bordrosu`}
      width={920}
      footer={file && (
        <div className={styles.pdfActions}>
          <a className={styles.action} href={file.url} target="_blank" rel="noopener noreferrer">Yeni sekmede aç</a>
          <a className={styles.action} href={file.url} download={file.filename}><DownloadOutlined /> PDF indir</a>
        </div>
      )}
    >
      {error ? <Alert type="error" showIcon message={error} /> : file ? (
        <iframe className={styles.pdfFrame} title={`${title} bordro PDF önizlemesi`} src={file.url} />
      ) : <p role="status" className="py-6">Bordro PDF hazırlanıyor…</p>}
    </Modal>
  );
}
