'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Alert, Button, Input, Modal } from 'antd';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { LeftOutlined, ReloadOutlined, RightOutlined, SearchOutlined } from '@ant-design/icons';
import { ArrowLeft, CheckCircle2, Download, Wallet } from 'lucide-react';
import '@/app/personel/personel-aura.css';
import { useKurum } from '@/lib/contexts/KurumContext';
import { downloadPersonelIbanExportXlsx } from '@/lib/personel-api';
import { downloadBlob } from '@/lib/download-file';
import BordroOdemeModal from '../components/BordroOdemeModal';
import PortalSelect from '@/components/ui/PortalSelect';
import { BordroIbanLine } from '../components/BordroIbanLine';
import { fetchHakedisler, fetchFinansOdemeSecenekleri, onaylaHakedis, onayGeriAlHakedis, odemeIptalHakedis, topluOnayla, topluOnayGeriAl } from '../services/api';
import { AY_ADLARI, odemeHesapMetni, type Hakedis, type HakedisDurumu } from '../types';
import { fmtTarih } from '../lib/contractCalc';
import { odemeGecmisiHref, type BordroDonemi } from '../lib/bordro-navigation';
import styles from './odeme-onay.module.css';

const base = '/admin/personel/sozlesmeler';
const money = new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'TRY' });
const monthToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit' });
const statusLabels: Record<HakedisDurumu, string> = {
  HESAPLANDI: 'Onay bekliyor', ONAYLANDI: 'Onaylandı', ODENDI: 'Ödendi', IPTAL: 'İptal',
};
const actionLabels = { approve: 'Bordroyu onayla', undo: 'Onayı geri al', reverse: 'Ödemeyi iptal et' };
type Action = { type: keyof typeof actionLabels; records: Hakedis[] };
type Scope = { branch: string; startYear?: number; endYear?: number; subeId: number; initialBordroPeriod?: BordroDonemi };

const amount = (rows: Hakedis[]) => rows.reduce((sum, row) => sum + Math.round(row.net_hakedis * 100), 0) / 100;
const canApprove = (h: Hakedis) => h.durum === 'HESAPLANDI' && h.personel_aktif !== false && h.net_hakedis >= 0;
const canPay = (h: Hakedis) => h.durum === 'ONAYLANDI' && h.net_hakedis >= 0;
const canSelect = (h: Hakedis) => canApprove(h) || h.durum === 'ONAYLANDI';

function initialPeriod(startYear?: number, endYear?: number) {
  const [year, month] = monthToday.format(new Date()).split('-').map(Number);
  if (startYear && endYear && (year * 100 + month < startYear * 100 + 9 || year * 100 + month > endYear * 100 + 8)) {
    return { year: startYear, month: 9 };
  }
  return { year, month };
}

export default function OdemeOnayClient({ initialBordroPeriod }: { initialBordroPeriod?: BordroDonemi }) {
  const { activeKurum, activeSube, activeEgitimYili, initialized, loading, error } = useKurum();
  if (!initialized || loading) return <PageLoadingCard label="Bordrolar yükleniyor…" />;
  if (error) return <Alert type="error" showIcon message={error} />;
  if (!activeKurum || !activeSube) return <Alert type="info" showIcon message="Bordroları görmek için kurum ve şube seçin." />;
  return <PaymentApproval key={`${activeKurum.id}:${activeSube.id}:${activeEgitimYili?.id}`}
    initialBordroPeriod={initialBordroPeriod} branch={activeSube.ad} subeId={activeSube.id} startYear={activeEgitimYili?.baslangic_yil} endYear={activeEgitimYili?.bitis_yil} />;
}

function PaymentApproval({ branch, subeId, startYear, endYear, initialBordroPeriod }: Scope) {
  const [period, setPeriod] = useState(() => initialBordroPeriod ?? initialPeriod(startYear, endYear));
  const [rows, setRows] = useState<Hakedis[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<HakedisDurumu | ''>('');
  const [selection, setSelection] = useState<Set<number>>(new Set());
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [payment, setPayment] = useState<Hakedis[]>([]);
  const [financeWrite, setFinanceWrite] = useState(false);
  const [financeError, setFinanceError] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<{ type: 'error' | 'success'; text: string } | null>(null);

  useEffect(() => {
    const request = new AbortController();
    setLoading(true);
    setLoadError('');
    setRows([]);
    setSelection(new Set());
    setExpandedId(null);
    fetchHakedisler(period.year, period.month, undefined, request.signal)
      .then((result) => {
        if (request.signal.aborted) return;
        if (result.success && Array.isArray(result.data)) setRows(result.data);
        else setLoadError(result.error || 'Bordrolar yüklenemedi.');
      })
      .catch(() => { if (!request.signal.aborted) setLoadError('Bordrolar yüklenemedi.'); })
      .finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [period.year, period.month, refresh]);

  useEffect(() => {
    const request = new AbortController();
    setFinanceWrite(false);
    setFinanceError(false);
    fetchFinansOdemeSecenekleri(request.signal).then((result) => {
      if (request.signal.aborted) return;
      if (result.success && result.data) setFinanceWrite(Boolean(result.data.finans_write || result.data.finans_manage));
      else setFinanceError(true);
    }).catch(() => { if (!request.signal.aborted) setFinanceError(true); });
    return () => request.abort();
  }, [refresh]);

  const groups = useMemo(() => ({
    HESAPLANDI: rows.filter((h) => h.durum === 'HESAPLANDI'),
    ONAYLANDI: rows.filter((h) => h.durum === 'ONAYLANDI'),
    ODENDI: rows.filter((h) => h.durum === 'ODENDI'),
    IPTAL: rows.filter((h) => h.durum === 'IPTAL'),
  }), [rows]);
  const activeRows = rows.filter((h) => h.durum !== 'IPTAL');
  const name = query.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
  const visible = (filter ? groups[filter] : rows).filter((h) => h.personel_ad.toLocaleLowerCase('tr-TR').includes(name));
  const eligible = visible.filter(canSelect);
  const selected = eligible.filter((h) => selection.has(h.id));
  const approvedSelection = selected.filter((h) => h.durum === 'ONAYLANDI');
  const payableSelection = selected.filter(canPay);
  const approvableSelection = selected.filter(canApprove);
  const selectedAll = eligible.length > 0 && selected.length === eligible.length;
  const nowYear = initialPeriod().year;
  const yearOptions = [...new Set([period.year, ...Array.from({ length: 6 }, (_, index) => nowYear - index + 1), ...(startYear ? [startYear] : []), ...(endYear ? [endYear] : [])])]
    .sort((a, b) => b - a);

  function changePeriod(year: number, month: number) {
    if (year === period.year && month === period.month) return;
    setSelection(new Set());
    setRows([]);
    setLoading(true);
    setNotice(null);
    setPeriod({ year, month });
  }

  function shift(delta: number) {
    const index = (period.year * 12 + period.month - 1) + delta;
    changePeriod(Math.floor(index / 12), index % 12 + 1);
  }

  function changeFilter(status: HakedisDurumu | '') {
    setFilter(status);
    setSelection(new Set());
    setExpandedId(null);
  }

  function setChecked(id: number, checked: boolean) {
    setSelection((previous) => {
      const next = new Set(previous);
      if (checked) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function refreshWithSuccess(text: string) {
    setPayment([]);
    setAction(null);
    setNotice({ type: 'success', text });
    setRefresh((value) => value + 1);
  }

  async function exportIban() {
    setExporting(true);
    try {
      const blob = await downloadPersonelIbanExportXlsx({ show_inactive: false });
      downloadBlob(blob, 'personel_iban_listesi.xlsx');
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : 'IBAN listesi indirilemedi.' });
    } finally {
      setExporting(false);
    }
  }

  const summary = (status: HakedisDurumu) => loading || loadError ? '—' : money.format(amount(groups[status]));
  return (
    <div className={`${styles.page} prs-page`}>
      <div className="prs-topbar">
        <Link href={base} className="prs-back-link">
          <ArrowLeft size={16} />
          <span>Sözleşmeler</span>
        </Link>
      </div>
      <header className="prs-hero">
        <div className="prs-hero-left">
          <div className="prs-hero-icon" aria-hidden="true">
            <CheckCircle2 size={24} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 className="prs-hero-title">Ödeme Onayı & Banka Çıkışı</h1>
            <p className="prs-hero-sub">
              {branch}{startYear && endYear ? ` · ${startYear}–${endYear} eğitim yılı` : ''}
            </p>
          </div>
        </div>
        <div className="prs-hero-actions">
          <Link href={`${base}/puantaj`} className="prs-btn prs-btn-ghost">
            <Wallet size={15} />
            <span>Maaş Bordrosu</span>
          </Link>
          <button type="button" className="prs-btn prs-btn-primary" disabled={exporting} onClick={exportIban}>
            <Download size={15} />
            <span>{exporting ? 'Hazırlanıyor…' : 'IBAN Listesi (.xlsx)'}</span>
          </button>
        </div>
      </header>

      <div className={styles.period} aria-label="Bordro dönemi">
        <strong>{AY_ADLARI[period.month]} {period.year}</strong>
        <div className={styles.controls}>
          <Button icon={<LeftOutlined />} aria-label="Önceki ay" onClick={() => shift(-1)} />
          <PortalSelect
            ariaLabel="Ay"
            size="sm"
            value={period.month}
            onChange={(val) => changePeriod(period.year, Number(val))}
            options={Object.entries(AY_ADLARI).map(([month, label]) => ({ value: Number(month), label }))}
          />
          <PortalSelect
            ariaLabel="Yıl"
            size="sm"
            value={period.year}
            onChange={(val) => changePeriod(Number(val), period.month)}
            options={yearOptions.map((year) => ({ value: year, label: String(year) }))}
          />
          <Button icon={<RightOutlined />} aria-label="Sonraki ay" onClick={() => shift(1)} />
          <Button icon={<ReloadOutlined />} aria-label="Yenile" disabled={loading} onClick={() => setRefresh((value) => value + 1)} />
        </div>
      </div>

      <div className={styles.metrics} aria-label="Dönem özeti">
        {(['HESAPLANDI', 'ONAYLANDI', 'ODENDI'] as const).map((status) => (
          <button key={status} type="button" aria-pressed={filter === status} onClick={() => changeFilter(filter === status ? '' : status)}>
            <small>{statusLabels[status]}</small><strong>{summary(status)}</strong>
            {!loading && !loadError && <span>{groups[status].length} bordro</span>}
          </button>
        ))}
        <div><small>Dönem net toplamı</small><strong>{loading || loadError ? '—' : money.format(amount(activeRows))}</strong>
          {!loading && !loadError && <span>{activeRows.length} bordro</span>}
        </div>
      </div>

      {financeError && !loadError && <Alert type="warning" showIcon message="Ödeme iptal yetkisi doğrulanamadı."
        action={<Button onClick={() => setRefresh((value) => value + 1)}>Tekrar dene</Button>} />}
      {notice && <Alert type={notice.type} message={notice.text} showIcon closable onClose={() => setNotice(null)} />}

      <section className={styles.panel} aria-label="Ödeme kayıtları">
        <div className={styles.toolbar}>
          <Input className={styles.search} aria-label="Personel ara" placeholder="Personel ara" allowClear prefix={<SearchOutlined />}
            value={query} onChange={(event) => { setQuery(event.target.value); setSelection(new Set()); setExpandedId(null); }} />
          <PortalSelect
            ariaLabel="Bordro durumu"
            size="sm"
            value={filter}
            onChange={(val) => changeFilter(val as HakedisDurumu | '')}
            options={[
              { value: '', label: 'Tüm durumlar' },
              ...Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
            ]}
          />
          {eligible.length > 0 && <label className={styles.selectAll}>
            <input type="checkbox" checked={selectedAll} onChange={() => setSelection(selectedAll ? new Set() : new Set(eligible.map((h) => h.id)))} />
            Görünen uygun bordroları seç
          </label>}
        </div>

        {selected.length > 0 && (
          <div className={styles.bulk}>
            <span>{selected.length} bordro seçili</span>
            {approvableSelection.length > 0 && <Button onClick={() => setAction({ type: 'approve', records: approvableSelection })}>Onayla ({approvableSelection.length})</Button>}
            {payableSelection.length > 0 && <Button type="primary" onClick={() => setPayment(payableSelection)}>
              Ödeme kaydet · {money.format(amount(payableSelection))}
            </Button>}
            {approvedSelection.length > 0 && <Button onClick={() => setAction({ type: 'undo', records: approvedSelection })}>Onayı geri al ({approvedSelection.length})</Button>}
            <Button type="text" onClick={() => setSelection(new Set())}>Temizle</Button>
          </div>
        )}

        {loading ? (
          <PageLoadingCard variant="inline" label="Bordrolar yükleniyor…" />
        ) : loadError ? (
          <div className={styles.empty}><Alert type="error" showIcon message={loadError}
            action={<Button onClick={() => setRefresh((value) => value + 1)}>Tekrar dene</Button>} /></div>
        ) : visible.length === 0 ? (
          <p className={styles.empty}>{rows.length === 0 ? 'Bu dönem için bordro kaydı yok.' : 'Filtrelere uygun bordro yok.'}</p>
        ) : (
          <>
            <div className={`${styles.row} ${styles.head}`} aria-hidden="true">
              <span>Personel</span><span>Net hakediş</span><span>Durum ve ödeme</span><span>İşlemler</span>
            </div>
            <ul className={styles.records}>
              {visible.map((h) => {
                const expanded = expandedId === h.id;
                return (
                  <li key={h.id}>
                    <div className={styles.row} data-selected={selection.has(h.id)}>
                      <div className={styles.person}>
                        {canSelect(h) && <input type="checkbox" checked={selection.has(h.id)} aria-label={`${h.personel_ad} bordrosunu seç`}
                          onChange={(event) => setChecked(h.id, event.target.checked)} />}
                        <div className={styles.personText}>
                          <Link href={odemeGecmisiHref(h.personel_id, 'odeme-onay', period.year, period.month)}>{h.personel_ad}</Link>
                          <div className={styles.meta}><small>{h.sozlesme_turu_display}</small>
                            <BordroIbanLine iban={h.personel_iban} sahibi={h.personel_iban_sahibi} />
                          </div>
                        </div>
                      </div>
                      <strong className={styles.net} data-negative={h.net_hakedis < 0}>{money.format(h.net_hakedis)}</strong>
                      <div className={styles.status}>
                        <span className={styles.badge} data-status={h.durum}>{h.durum_display || statusLabels[h.durum]}</span>
                        {h.personel_aktif === false && <small className={styles.warning}>Pasif personel</small>}
                        {h.odeme_tarihi && <small>{fmtTarih(h.odeme_tarihi)}</small>}
                        {h.durum === 'ODENDI' && <small>{odemeHesapMetni(h.odeme_hesaplari, h.durum)}</small>}
                        {(h.durum === 'HESAPLANDI' || h.durum === 'ONAYLANDI') && h.net_hakedis < 0
                          && <small className={styles.warning}>Net tutar negatif</small>}
                      </div>
                      <div className={styles.rowActions}>
                        {canApprove(h) && <Button onClick={() => setAction({ type: 'approve', records: [h] })}>Onayla</Button>}
                        {canPay(h) && <Button type="primary" onClick={() => setPayment([h])}>Ödeme kaydet</Button>}
                        {h.durum === 'ONAYLANDI' && <Button onClick={() => setAction({ type: 'undo', records: [h] })}>Onayı geri al</Button>}
                        {h.durum === 'ODENDI' && (!h.finans_gider_id || financeWrite) && (
                          <Button danger onClick={() => setAction({ type: 'reverse', records: [h] })}>Ödemeyi iptal et</Button>
                        )}
                        <Button type="text" aria-expanded={expanded} onClick={() => setExpandedId(expanded ? null : h.id)}>
                          {expanded ? 'Kalemleri gizle' : 'Bordro kalemleri'}
                        </Button>
                      </div>
                    </div>
                    {expanded && <Breakdown row={h} />}
                  </li>
                );
              })}
            </ul>
            <div className={styles.footer}><span>{visible.length} bordro</span>
              <strong>Görünen net toplam{visible.some((h) => h.durum === 'IPTAL') ? ' (iptal hariç)' : ''} · {money.format(amount(visible.filter((h) => h.durum !== 'IPTAL')))}</strong>
            </div>
          </>
        )}
      </section>

      {payment.length > 0 && <BordroOdemeModal open hakedisler={payment} subeId={subeId}
        onClose={() => setPayment([])} onSuccess={refreshWithSuccess} />}
      {action && <ApprovalDialog action={action} onClose={() => setAction(null)} onSuccess={refreshWithSuccess} />}
    </div>
  );
}

function Breakdown({ row }: { row: Hakedis }) {
  const items: [string, number][] = [
    ['Sabit maaş', row.sabit_maas], ['Ders ücreti', row.ders_ucreti_toplam], ['Özel ders', row.ozel_ders_hakedis_toplam ?? 0],
    ['Prim', row.prim], ['Fazla mesai', row.fazla_mesai], ['Ek ödeme', row.ek_odeme],
    ['Brüt', row.brut_toplam], ['Avans mahsubu', row.avans], ['Diğer kesintiler', row.kesintiler], ['Net hakediş', row.net_hakedis],
  ];
  return <dl className={styles.breakdown}>{items.filter(([label, sum]) => sum !== 0 || label === 'Net hakediş').map(([label, sum]) => (
    <div key={label}><dt>{label}</dt><dd>{money.format(sum)}</dd></div>
  ))}{row.notlar && <div><dt>Notlar</dt><dd>{row.notlar}</dd></div>}</dl>;
}

function ApprovalDialog({ action, onClose, onSuccess }: {
  action: Action; onClose: () => void; onSuccess: (text: string) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [details, setDetails] = useState<string[]>([]);
  const ids = action.records.map((h) => h.id);

  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    setDetails([]);
    try {
      const [id] = ids;
      const result = action.type === 'reverse' ? await odemeIptalHakedis(id)
        : action.type === 'undo' ? await (ids.length === 1 ? onayGeriAlHakedis(id) : topluOnayGeriAl(ids))
        : await (ids.length === 1 ? onaylaHakedis(id) : topluOnayla(ids));
      if (!result.success) {
        const failures = result.data && 'hatalar' in result.data ? result.data.hatalar : [];
        if (failures.length) {
          setError('Toplu işlem tamamlanamadı. Bordrolar değiştirilmedi.');
          setDetails(failures);
        } else {
          const message = result.error || 'İşlem tamamlanamadı.';
          setError(ids.length === 1 ? `${action.records[0].personel_ad}: ${message}` : message);
        }
        return;
      }
      onSuccess(action.type === 'reverse' ? 'Bordro ödemesi iptal edildi.'
        : action.type === 'undo' ? `${ids.length} bordronun onayı geri alındı.` : `${ids.length} bordro onaylandı.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : 'İşlem tamamlanamadı.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open title={actionLabels[action.type]} okText={action.type === 'approve' ? 'Onayla' : actionLabels[action.type]}
      onOk={save} cancelText="Vazgeç" onCancel={() => { if (!saving) onClose(); }} confirmLoading={saving}
      maskClosable={false} closable={!saving} keyboard={!saving} cancelButtonProps={{ disabled: saving }}
      okButtonProps={{ danger: action.type === 'reverse' }}>
      <div className={styles.confirmation}>
        <p><strong>{ids.length} bordro · {money.format(amount(action.records))} net</strong></p>
        <ul>{action.records.map((h) => <li key={h.id}><span>{h.personel_ad}</span><strong>{money.format(h.net_hakedis)}</strong></li>)}</ul>
        {action.type === 'reverse' && <p>Bordro onaylı duruma döner. {action.records[0].finans_gider_id ? 'Bağlı finans ve masraf hareketleri terslenir.' : ''}</p>}
        {action.type === 'undo' && <p>Bordrolar hesaplandı durumuna döner.</p>}
        {error && <Alert type="error" showIcon message={error} description={details.length > 0 && (
          <ul>{details.map((item, index) => <li key={index}>{item}</li>)}</ul>
        )} />}
      </div>
    </Modal>
  );
}
