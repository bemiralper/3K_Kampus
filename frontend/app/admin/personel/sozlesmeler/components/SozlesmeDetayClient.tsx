'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Alert, Button, Tag } from 'antd';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { ArrowLeftOutlined, DownloadOutlined, EditOutlined, EyeOutlined } from '@ant-design/icons';
import { useKurum } from '@/lib/contexts/KurumContext';
import { downloadSozlesmePdf, fetchSozlesme } from '../services/api';
import type { MaasPlaniSatiri, Sozlesme } from '../types';
import { AY_ADLARI, DURUM_LABELS } from '../types';
import { calcCalisilanGun, calcToplamCalismaSuresi, fmtAySuresi, fmtTarih, fmtTLDec, GUN_ADLARI } from '../lib/contractCalc';
import SozlesmePdfPreview from './SozlesmePdfPreview';
import styles from './sozlesme-detay.module.css';

const listUrl = '/admin/personel/sozlesmeler';
const statusColors: Record<Sozlesme['durum'], string> = {
  TASLAK: 'default', AKTIF: 'success', PASIF: 'warning', ASKIDA: 'warning',
  FESHEDILDI: 'error', SURESI_DOLMU: 'default', SONA_ERDI: 'default',
};
const feeLabels: Record<string, string> = { SAAT_BASI: 'Saat başı', DERS_BASI: 'Ders başı', AYLIK_PAKET: 'Aylık paket' };
const money = (value: number) => Number.isInteger(value)
  ? `${value.toLocaleString('tr-TR')} ₺`
  : fmtTLDec(value);

function duration(hours: number) {
  const minutes = Math.round(hours * 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h} saat${m ? ` ${m} dk` : ''}` : m ? `${m} dk` : '0 saat';
}

function monthLabel(date: string) {
  return `${AY_ADLARI[Number(date.slice(5, 7))]} ${date.slice(0, 4)}`;
}

function panelTitle(id: string, title: string) {
  return <h2 id={id} className={styles.panelTitle}>{title}</h2>;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>;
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

export default function SozlesmeDetayClient({ sozlesmeId, activationPending }: { sozlesmeId: number; activationPending?: boolean }) {
  const { activeKurum, activeSube, activeEgitimYili, initialized } = useKurum();
  if (!initialized) return <PageLoadingCard label="Sözleşme detayı yükleniyor…" />;
  return <ContractDetails key={`${sozlesmeId}:${activeKurum?.id}:${activeSube?.id}:${activeEgitimYili?.id}`} id={sozlesmeId} activationPending={activationPending} />;
}

function ContractDetails({ id, activationPending }: { id: number; activationPending?: boolean }) {
  const [contract, setContract] = useState<Sozlesme | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState('');
  const [pdfError, setPdfError] = useState('');
  const [downloading, setDownloading] = useState(false);
  const [preview, setPreview] = useState(false);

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

  const back = <Link href={listUrl} className={styles.back}><ArrowLeftOutlined /> Sözleşmeler</Link>;
  if (!contract) {
    return (
      <div className={styles.page}>
        {back}
        {error ? <Alert type="error" showIcon message={error} action={
          <Button onClick={() => { setError(''); setAttempt(attempt + 1); }}>Tekrar dene</Button>
        } /> : <PageLoadingCard label="Sözleşme detayı yükleniyor…" />}
      </div>
    );
  }

  const s = contract;
  const plan = [...(s.maas_plani ?? [])].sort((a, b) => a.baslangic_tarihi.localeCompare(b.baslangic_tarihi) || a.sira_no - b.sira_no);
  const planTotal = s.ozet?.toplam_maas ?? plan.reduce((sum, row) => sum + row.maas, 0);
  const months = s.ozet?.toplam_calisma_suresi_ay ?? calcToplamCalismaSuresi(plan, s.baslangic_tarihi, s.bitis_tarihi);
  const days = calcCalisilanGun(s.baslangic_tarihi, s.bitis_tarihi);
  const usesSalary = s.sozlesme_turu !== 'DERS_UCRETLI';
  const usesLesson = s.ders_ucreti_aktif || s.sozlesme_turu !== 'TAM_ZAMANLI' || s.ders_ucretleri.length > 0;
  const hasGeneralFee = s.ders_birim_ucret != null && s.ders_birim_ucret > 0;
  const variations = new Set(plan.map((item) => item.maas)).size > 1;
  const planWarnings = usesSalary ? getPlanWarnings(plan, s.baslangic_tarihi, s.bitis_tarihi) : [];
  const title = s.belge_basligi || (s.is_ogretmen ? 'Öğretmen İş Sözleşmesi' : 'Personel İş Sözleşmesi');

  return (
    <div className={styles.page}>
      {back}
      <header className={styles.hero}>
        <div className={styles.identity}>
          <span className={styles.avatar} aria-hidden="true">
            {s.personel_foto ? <img src={s.personel_foto} alt="" /> : s.personel_ad.slice(0, 1)}
          </span>
          <div className="min-w-0">
            <h1>{s.personel_ad}</h1>
            <p>{[s.sozlesme_no, title].filter(Boolean).join(' · ')}</p>
            <div className={styles.tags}>
              <Tag color={statusColors[s.durum]}>{DURUM_LABELS[s.durum] || s.durum_display}</Tag>
              <Tag color="geekblue">{s.sozlesme_turu_display}</Tag>
              {s.brans_snapshot && <Tag>{s.brans_snapshot}</Tag>}
            </div>
          </div>
        </div>
        <div className={styles.actions}>
          <Button icon={<EyeOutlined />} onClick={() => setPreview(true)}>PDF önizle</Button>
          <Button icon={<DownloadOutlined />} loading={downloading} onClick={download}>PDF indir</Button>
          <Button type="primary" icon={<EditOutlined />} href={`${listUrl}/${s.id}/duzenle`}>Düzenle</Button>
        </div>
      </header>

      {activationPending && s.durum === 'TASLAK' && (
        <Alert type="warning" showIcon message="Sözleşme taslak olarak kaydedildi. Listeden aktifleştirmeyi yeniden deneyebilirsiniz." />
      )}
      {pdfError && <Alert type="error" showIcon message={pdfError} />}
      {s.durum === 'FESHEDILDI' && (
        <Alert type="warning" showIcon message={`Fesih · ${fmtTarih(s.fesih_tarihi)}`} description={s.fesih_sebebi || undefined} />
      )}

      <dl className={styles.metrics}>
        <div><dt>Sözleşme süresi</dt><dd>{months > 0 ? fmtAySuresi(months) : '—'}</dd>{days > 0 && <small>{days} takvim günü</small>}</div>
        {usesSalary && (
          <>
            <div><dt>Maaş planı toplamı</dt><dd>{plan.length ? money(planTotal) : '—'}</dd><small>{plan.length} dönem</small></div>
            <div><dt>{variations ? 'Plan dönemi ortalaması' : 'Sabit aylık net ücret'}</dt>
              <dd>{variations ? money(planTotal / plan.length) : money(plan[0]?.maas ?? s.net_maas)}</dd>
            </div>
          </>
        )}
        {usesLesson && <div><dt>Genel ders ücreti</dt><dd>{hasGeneralFee ? money(s.ders_birim_ucret!) : '—'}</dd>
          {s.ders_ucret_tipi && <small>{feeLabels[s.ders_ucret_tipi] || s.ders_ucret_tipi}</small>}
        </div>}
        {!usesLesson && s.ozet && <div><dt>Haftalık mesai</dt><dd>{duration(s.ozet.haftalik_calisma_saati)}</dd></div>}
      </dl>

      <div className={styles.twoColumns}>
        <section className={styles.panel} aria-labelledby="sozlesme-bilgileri">
          {panelTitle('sozlesme-bilgileri', 'Sözleşme bilgileri')}
          <dl className={styles.fields}>
            <Field label="Eğitim yılı">{s.egitim_yili_display}</Field>
            <Field label="Şube">{s.sube_ad || '—'}</Field>
            <Field label="Başlangıç">{fmtTarih(s.baslangic_tarihi)}</Field>
            <Field label="Bitiş">{fmtTarih(s.bitis_tarihi)}</Field>
            {s.duzenlenme_tarihi && <Field label="Düzenlenme tarihi">{fmtTarih(s.duzenlenme_tarihi)}</Field>}
            {s.sgk_gun > 0 && <Field label="SGK günü">{s.sgk_gun}</Field>}
            {s.gorev_snapshot && <Field label="Görev">{s.gorev_snapshot}</Field>}
            {s.departman_snapshot && <Field label="Departman">{s.departman_snapshot}</Field>}
            {s.personel_no_snapshot && <Field label="Personel numarası">{s.personel_no_snapshot}</Field>}
          </dl>
          {s.notlar && <p className={styles.note}><strong>Notlar</strong><br />{s.notlar}</p>}
        </section>

        {usesSalary && (
          <section className={styles.panel} aria-labelledby="calisma-duzeni">
            {panelTitle('calisma-duzeni', 'Haftalık çalışma düzeni')}
            {s.ozet && <p className={styles.sectionHint}>Toplam mesai · {duration(s.ozet.haftalik_calisma_saati)}</p>}
            <dl className={styles.schedule}>
              {Object.entries(GUN_ADLARI).map(([day, name]) => {
                const shift = s.mesai_saatleri?.find((row) => row.gun === Number(day));
                const leave = (shift && !shift.aktif) || s.haftalik_izin_gunleri?.includes(Number(day));
                return (
                  <Field key={day} label={name}>
                    {leave ? 'İzin' : !shift?.baslangic || !shift.bitis ? 'Saat tanımlı değil'
                      : <>{shift.baslangic} – {shift.bitis}{shift.mola_dakika > 0 && <small>{shift.mola_dakika} dk mola</small>}</>}
                  </Field>
                );
              })}
            </dl>
          </section>
        )}
      </div>

      {usesLesson && (
        <section className={styles.panel} aria-labelledby="ders-ucretleri">
          {panelTitle('ders-ucretleri', 'Ders ücretleri')}
          <dl className={styles.fields}>
            <Field label="Genel birim ücret">{hasGeneralFee ? money(s.ders_birim_ucret!) : 'Tanımlı değil'}</Field>
            {s.ders_ucret_tipi && <Field label="Ücret tipi">{feeLabels[s.ders_ucret_tipi] || s.ders_ucret_tipi}</Field>}
          </dl>
          {s.ders_ucretleri.length > 0 && (
            <ul className={styles.tariffs}>
              {s.ders_ucretleri.map((fee, index) => (
                <li key={fee.id ?? index}>
                  <div><strong>{fee.brans_ad || 'Genel tarife'}</strong><small>{fee.ucret_tipi_display || feeLabels[fee.ucret_tipi]}</small></div>
                  <strong>{money(fee.birim_ucret)}</strong>
                  {fee.notlar && <p>{fee.notlar}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {usesSalary && (
        <section className={styles.panel} aria-labelledby="maas-plani">
          <div className={styles.sectionHeading}>
            {panelTitle('maas-plani', 'Maaş planı')}
            {plan.length > 0 && <span>{plan.length} dönem · {plan.reduce((sum, row) => sum + row.calisilan_gun, 0)} plan günü · {money(planTotal)}</span>}
          </div>
          {planWarnings.length > 0 && <Alert type="warning" showIcon message={planWarnings.join(' ')} />}
          {plan.length ? (
            <ul className={styles.plan}>
              <li className={styles.planHead} aria-hidden="true"><span>Dönem</span><span>Tarih aralığı</span><span>Plan günü</span><span>Net ücret</span></li>
              {plan.map((row) => (
                <li key={row.id ?? row.sira_no} className={styles.planRow}>
                  <strong>{monthLabel(row.baslangic_tarihi)}</strong>
                  <span className={styles.planDate}>{fmtTarih(row.baslangic_tarihi)} – {fmtTarih(row.bitis_tarihi)}</span>
                  <span className={styles.planDays}>{row.calisilan_gun} gün</span>
                  <strong className={styles.planAmount}>{money(row.maas)}</strong>
                  {row.aciklama && <p className={styles.planNote}>{row.aciklama}</p>}
                </li>
              ))}
            </ul>
          ) : <p className={styles.sectionHint}>Maaş planı tanımlı değil.</p>}
        </section>
      )}

      {!!s.maddeler?.length && (
        <details className={styles.panel}>
          <summary className={styles.panelTitle}>Sözleşme maddeleri ({s.maddeler.length})</summary>
          <ol className={styles.clauses}>{s.maddeler.map((item) => <li key={item.id ?? item.sira}>{item.metin}</li>)}</ol>
        </details>
      )}

      <div className={styles.footer}>
        <Link href={`${listUrl}/personel-detay/${s.personel_id}?sozlesme=${s.id}`}>Ödeme geçmişi</Link>
        {s.dogrulama_kodu && <span>Doğrulama kodu · {s.dogrulama_kodu}</span>}
      </div>
      {preview && <SozlesmePdfPreview id={id} onClose={() => setPreview(false)} />}
    </div>
  );
}
