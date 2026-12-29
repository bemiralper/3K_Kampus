'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, Button, Checkbox, Dropdown, Empty, Input, Modal, Pagination } from 'antd';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import type { MenuProps } from 'antd';
import {
  CheckCircleOutlined, CloseCircleOutlined,
  DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined,
  MoreOutlined, PauseCircleOutlined, ReloadOutlined, SearchOutlined,
} from '@ant-design/icons';
import { BarChart3, CheckCircle2, FileText, Plus, Wallet } from 'lucide-react';
import '@/app/personel/personel-aura.css';
import { useKurum } from '@/lib/contexts/KurumContext';
import AppDatePicker from '@/components/ui/AppDatePicker';
import PortalSelect from '@/components/ui/PortalSelect';
import SozlesmePdfPreview from './components/SozlesmePdfPreview';
import { changeSozlesmeDurum, deleteSozlesme, downloadSozlesmePdf, fetchSozlesmeFesihEtkisi, fetchSozlesmeler, fetchSozlesmeStats } from './services/api';
import type { FesihEtkisi, FesihMeta, SozlesmeDurumu, SozlesmeListItem, SozlesmeStats, SozlesmeTuru } from './types';
import { DURUM_LABELS, SOZLESME_TURU_LABELS } from './types';
import { calcCalisilanGun, fmtTarih } from './lib/contractCalc';
import styles from './sozlesmeler.module.css';

const baseUrl = '/admin/personel/sozlesmeler';
const money = new Intl.NumberFormat('tr-TR', {
  style: 'currency', currency: 'TRY', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const isoToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });
const units: Record<string, string> = { SAAT_BASI: 'saat başı', DERS_BASI: 'ders başı', AYLIK_PAKET: 'aylık paket' };
const briefTypes: Record<SozlesmeTuru, string> = { KARMA: 'Karma', TAM_ZAMANLI: 'Tam zamanlı', DERS_UCRETLI: 'Ders ücretli' };

type ContractAction = { item: SozlesmeListItem; type: 'delete' | 'activate' | 'pause' | 'terminate' };
const actionTitles = {
  delete: 'Sözleşmeyi sil', activate: 'Sözleşmeyi aktifleştir',
  pause: 'Sözleşmeyi pasife al', terminate: 'Sözleşmeyi feshet',
};
const targetStatus = { activate: 'AKTIF', pause: 'PASIF', terminate: 'FESHEDILDI' } as const;

export default function SozlesmelerClient() {
  const { activeKurum, activeSube, activeEgitimYili, initialized, loading, error } = useKurum();
  if (!initialized || loading) return <PageLoadingCard label="Sözleşmeler yükleniyor…" />;
  if (error) return <Alert type="error" showIcon message={error} />;
  if (!activeKurum || !activeSube) return <Alert type="info" showIcon message="Sözleşmeleri görmek için kurum ve şube seçin." />;

  const year = activeEgitimYili ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}` : '';
  return <ContractList key={`${activeKurum.id}:${activeSube.id}:${activeEgitimYili?.id}`} branch={activeSube.ad} year={year} />;
}

function ContractList({ branch, year }: { branch: string; year: string }) {
  const router = useRouter();
  const [records, setRecords] = useState<SozlesmeListItem[]>([]);
  const [stats, setStats] = useState<SozlesmeStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [statsError, setStatsError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [allYears, setAllYears] = useState(false);
  const [sort, setSort] = useState('new');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [previewId, setPreviewId] = useState<number | null>(null);
  const [downloadingId, setDownloadingId] = useState<number | null>(null);
  const [action, setAction] = useState<ContractAction | null>(null);
  const [notice, setNotice] = useState<{ type: 'error' | 'success' | 'warning'; text: string } | null>(null);

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setSearch(query.trim().replace(/\s+/g, ' '));
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError('');
    setRecords([]);
    setPage(1);
    const filters: Record<string, string> = {};
    if (search) filters.search = search;
    if (status) filters.durum = status;
    if (type) filters.sozlesme_turu = type;
    if (allYears) filters.tum_yillar = '1';
    fetchSozlesmeler(filters, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.success && Array.isArray(result.data)) setRecords(result.data);
        else setLoadError(result.error || 'Sözleşmeler yüklenemedi.');
      })
      .catch(() => { if (!controller.signal.aborted) setLoadError('Sözleşmeler yüklenemedi.'); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [search, status, type, allYears, refresh]);

  useEffect(() => {
    const controller = new AbortController();
    setStats(null);
    setStatsError('');
    fetchSozlesmeStats(allYears ? { tum_yillar: '1' } : undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.success && result.data) setStats(result.data);
        else setStatsError(result.error || 'Sözleşme özeti yüklenemedi.');
      })
      .catch(() => { if (!controller.signal.aborted) setStatsError('Sözleşme özeti yüklenemedi.'); });
    return () => controller.abort();
  }, [allYears, refresh]);

  const sorted = useMemo(() => {
    if (sort === 'person') return [...records].sort((a, b) => a.personel_ad.localeCompare(b.personel_ad, 'tr'));
    if (sort === 'end') return [...records].sort((a, b) => (a.bitis_tarihi ?? '9999').localeCompare(b.bitis_tarihi ?? '9999'));
    return records;
  }, [records, sort]);

  const filtered = Boolean(query.trim() || status || type);
  const shown = sorted.slice((page - 1) * pageSize, page * pageSize);
  const today = isoToday.format(new Date());

  function resetFilters() {
    setQuery('');
    setSearch('');
    setStatus('');
    setType('');
    setPage(1);
  }

  async function download(id: number) {
    if (downloadingId !== null) return;
    setDownloadingId(id);
    setNotice(null);
    try {
      const result = await downloadSozlesmePdf(id);
      if (!result.success) setNotice({ type: 'error', text: result.error || 'PDF indirilemedi.' });
    } catch {
      setNotice({ type: 'error', text: 'PDF indirilemedi.' });
    } finally {
      setDownloadingId(null);
    }
  }

  function menu(item: SozlesmeListItem): MenuProps {
    const canActivate = ['TASLAK', 'PASIF', 'ASKIDA'].includes(item.durum);
    const canTerminate = canActivate || item.durum === 'AKTIF';
    return {
      items: [
        { key: 'edit', icon: <EditOutlined />, label: 'Düzenle' },
        { key: 'preview', icon: <EyeOutlined />, label: 'PDF önizle' },
        { key: 'download', icon: <DownloadOutlined />, label: downloadingId === item.id ? 'PDF hazırlanıyor…' : 'PDF indir', disabled: downloadingId !== null },
        { type: 'divider' },
        ...(canActivate ? [{ key: 'activate', icon: <CheckCircleOutlined />, label: 'Aktifleştir' }] : []),
        ...(item.durum === 'AKTIF' ? [{ key: 'pause', icon: <PauseCircleOutlined />, label: 'Pasife al' }] : []),
        ...(canTerminate ? [{ key: 'terminate', icon: <CloseCircleOutlined />, label: 'Feshet', danger: true }] : []),
        { key: 'delete', icon: <DeleteOutlined />, label: 'Sil', danger: true },
      ],
      onClick: ({ key }) => {
        if (key === 'edit') router.push(`${baseUrl}/${item.id}/duzenle`);
        if (key === 'preview') setPreviewId(item.id);
        if (key === 'download') void download(item.id);
        if (key === 'activate' || key === 'pause' || key === 'terminate' || key === 'delete') setAction({ item, type: key });
      },
    };
  }

  return (
    <div className={`${styles.page} prs-page`}>
      <header className="prs-hero">
        <div className="prs-hero-left">
          <div className="prs-hero-icon" aria-hidden="true">
            <FileText size={24} />
          </div>
          <div style={{ minWidth: 0 }}>
            <h1 className="prs-hero-title">Personel Sözleşmeleri</h1>
            <p className="prs-hero-sub">
              {[branch, allYears ? 'Tüm eğitim yılları' : year].filter(Boolean).join(' · ')}
            </p>
          </div>
        </div>
        <div className="prs-hero-actions">
          <div className="prs-segmented" role="navigation" aria-label="Bordro ve raporlar">
            <Link href={`${baseUrl}/puantaj`} className="prs-seg-btn" style={{ textDecoration: 'none' }}>
              <Wallet size={14} />
              <span>Maaş Bordrosu</span>
            </Link>
            <Link href={`${baseUrl}/odeme-onay`} className="prs-seg-btn" style={{ textDecoration: 'none' }}>
              <CheckCircle2 size={14} />
              <span>Ödeme Onayı</span>
            </Link>
            <Link href={`${baseUrl}/rapor`} className="prs-seg-btn" style={{ textDecoration: 'none' }}>
              <BarChart3 size={14} />
              <span>Raporlar</span>
            </Link>
          </div>
          <Link href={`${baseUrl}/yeni`} className="prs-btn prs-btn-primary">
            <Plus size={16} />
            <span>Yeni Sözleşme</span>
          </Link>
        </div>
      </header>

      <div className={styles.metrics} aria-label="Sözleşme özeti">
        {[
          { key: '', label: 'Toplam sözleşme', value: stats?.toplam },
          { key: 'AKTIF', label: 'Aktif', value: stats?.aktif },
          { key: 'TASLAK', label: 'Taslak', value: stats?.taslak },
        ].map((item) => (
          <button key={item.label} type="button" className={styles.metric} aria-pressed={status === item.key}
            onClick={() => setStatus(status === item.key ? '' : item.key)}>
            <small>{item.label}</small><strong>{item.value ?? '—'}</strong>
          </button>
        ))}
        <div className={styles.metric}>
          <small>Aktif sözleşmelerin net plan toplamı</small>
          <strong>{stats ? money.format(stats.aktif_net_plan_toplami) : '—'}</strong>
        </div>
      </div>
      {notice && <Alert type={notice.type} showIcon closable onClose={() => setNotice(null)} message={notice.text} />}
      {statsError && !loadError && <Alert type="warning" showIcon message={statsError} action={<Button size="small" onClick={() => setRefresh((n) => n + 1)}>Yenile</Button>} />}

      <section className={styles.panel} aria-label="Sözleşme listesi">
        <div className={styles.toolbar}>
          <Input className={styles.search} allowClear prefix={<SearchOutlined />} aria-label="Personel veya sözleşme numarası ara"
            placeholder="Personel veya sözleşme no ara" value={query} onChange={(event) => setQuery(event.target.value)} />
          <div className={styles.filters}>
            <PortalSelect
              ariaLabel="Durum"
              size="sm"
              value={status}
              onChange={(val) => setStatus(val)}
              options={[
                { value: '', label: 'Tüm durumlar' },
                ...Object.entries(DURUM_LABELS).map(([value, label]) => ({ value, label })),
              ]}
            />
            <PortalSelect
              ariaLabel="Çalışma tipi"
              size="sm"
              value={type}
              onChange={(val) => setType(val)}
              options={[
                { value: '', label: 'Tüm çalışma tipleri' },
                ...Object.entries(SOZLESME_TURU_LABELS).map(([value, label]) => ({ value, label })),
              ]}
            />
            <PortalSelect
              ariaLabel="Sıralama"
              size="sm"
              value={sort}
              onChange={(val) => { setSort(val); setPage(1); }}
              options={[
                { value: 'new', label: 'En yeni kayıt' },
                { value: 'end', label: 'Bitiş tarihi yakın' },
                { value: 'person', label: 'Personel A–Z' },
              ]}
            />
            <label className={styles.year}><input type="checkbox" checked={allYears} onChange={(event) => setAllYears(event.target.checked)} /> Tüm yıllar</label>
            <Button icon={<ReloadOutlined />} aria-label="Listeyi yenile" onClick={() => setRefresh((n) => n + 1)} disabled={loading} />
          </div>
        </div>
        {!loading && !loadError && (
          <div className={styles.results}>
            <span role="status">{sorted.length} sözleşme</span>
            {filtered && <button type="button" onClick={resetFilters}>Filtreleri temizle</button>}
          </div>
        )}
        {loading ? (
          <PageLoadingCard variant="inline" label="Sözleşmeler yükleniyor…" />
        ) : loadError ? (
          <div className={styles.placeholder}>
            <Alert type="error" showIcon message={loadError} action={<Button onClick={() => setRefresh((n) => n + 1)}>Tekrar dene</Button>} />
          </div>
        ) : shown.length ? (
          <>
            <div className={`${styles.row} ${styles.head}`} aria-hidden="true">
              <span>Personel</span><span>Durum</span><span>Sözleşme dönemi</span><span>Ücret</span><span>İşlem</span>
            </div>
            <ul className={styles.records}>
              {shown.map((item) => {
                const remaining = calcCalisilanGun(today, item.bitis_tarihi) - 1;
                const endsSoon = item.durum === 'AKTIF' && remaining >= 0 && remaining <= 30;
                const subtitle = [item.sozlesme_no, item.brans_snapshot, item.gorev_snapshot].filter(Boolean).join(' · ');
                return (
                  <li className={styles.row} key={item.id}>
                    <div className={styles.person}>
                      <span className={styles.avatar} aria-hidden="true">
                        {item.personel_foto ? <img src={item.personel_foto} alt="" /> : item.personel_ad.slice(0, 1)}
                      </span>
                      <div className={styles.personText}>
                        <Link href={`${baseUrl}/${item.id}`} className={styles.name}>{item.personel_ad}</Link>
                        {subtitle && <small>{subtitle}</small>}
                      </div>
                    </div>
                    <div className={styles.status}>
                      <span className={styles.badge} data-status={item.durum}>{DURUM_LABELS[item.durum]}</span>
                      <small>{briefTypes[item.sozlesme_turu]}</small>
                    </div>
                    <div className={styles.period}>
                      <span>{fmtTarih(item.baslangic_tarihi)} – {fmtTarih(item.bitis_tarihi)}</span>
                      {allYears && <small>{item.egitim_yili_display} eğitim yılı</small>}
                      {endsSoon && <small className={styles.warning}>{remaining === 0 ? 'Bugün bitiyor' : `${remaining} gün kaldı`}</small>}
                    </div>
                    <ContractPay item={item} />
                    <div className={styles.rowActions}>
                      <Dropdown menu={menu(item)} trigger={['click']} placement="bottomRight">
                        <Button icon={<MoreOutlined />} aria-label={`${item.personel_ad} işlemleri`} />
                      </Dropdown>
                    </div>
                  </li>
                );
              })}
            </ul>
            {sorted.length > 20 && (
              <div className={styles.pager}>
                <Pagination current={page} pageSize={pageSize} total={sorted.length} pageSizeOptions={[20, 40, 80]}
                  showSizeChanger showLessItems onChange={(next, size) => { setPage(size === pageSize ? next : 1); setPageSize(size); }}
                  locale={{ items_per_page: '/ sayfa', prev_page: 'Önceki sayfa', next_page: 'Sonraki sayfa' }} />
              </div>
            )}
          </>
        ) : (
          <div className={styles.placeholder}>
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filtered ? 'Filtrelere uygun sözleşme bulunamadı.' : 'Bu kapsamda sözleşme bulunmuyor.'}>
              {filtered && <Button onClick={resetFilters}>Filtreleri temizle</Button>}
            </Empty>
          </div>
        )}
      </section>

      {previewId !== null && <SozlesmePdfPreview id={previewId} onClose={() => setPreviewId(null)} />}
      {action && <ContractActionDialog action={action} today={today} onClose={() => setAction(null)} onSuccess={(text, noticeType = 'success') => {
        setAction(null);
        setNotice({ type: noticeType, text });
        setRefresh((n) => n + 1);
      }} />}
    </div>
  );
}

function ContractPay({ item }: { item: SozlesmeListItem }) {
  const low = item.plan_en_dusuk_net ?? item.net_maas;
  const high = item.plan_en_yuksek_net ?? item.net_maas;
  const showSalary = item.sozlesme_turu !== 'DERS_UCRETLI';
  const rate = item.ders_birim_ucret ?? 0;
  const hasLesson = item.ders_ucreti_aktif || item.sozlesme_turu !== 'TAM_ZAMANLI' || item.brans_tarifesi_var;
  const unit = item.ders_ucret_tipi ? units[item.ders_ucret_tipi] : undefined;
  return (
    <div className={styles.pay}>
      {showSalary && <strong>{low !== high ? `${money.format(low)} – ${money.format(high)}` : money.format(low)}</strong>}
      {showSalary && <small>{low !== high ? 'Net plan aralığı' : 'Net maaş'}{item.plan_donem_sayisi > 0 && ` · ${item.plan_donem_sayisi} dönem`}</small>}
      {hasLesson && (
        <small>{rate > 0 ? `${money.format(rate)} ${unit || 'birim ders ücreti'}`
          : item.brans_tarifesi_var ? 'Branşa özel ders tarifesi' : 'Ders ücreti tanımlı değil'}</small>
      )}
    </div>
  );
}

function ContractActionDialog({ action, today, onClose, onSuccess }: {
  action: ContractAction;
  today: string;
  onClose: () => void;
  onSuccess: (message: string, noticeType?: 'success' | 'warning') => void;
}) {
  const { item, type } = action;
  const [terminationDate, setTerminationDate] = useState(item.bitis_tarihi && item.bitis_tarihi < today ? item.bitis_tarihi : today);
  const [reason, setReason] = useState('');
  const [impact, setImpact] = useState<FesihEtkisi | null>(null);
  const [impactLoading, setImpactLoading] = useState(false);
  const [closeAssignment, setCloseAssignment] = useState(true);
  const [deactivatePersonel, setDeactivatePersonel] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dangerous = type === 'delete' || type === 'terminate';
  const invalidDate = !terminationDate || terminationDate > today
    || (item.baslangic_tarihi && terminationDate < item.baslangic_tarihi)
    || (item.bitis_tarihi && terminationDate > item.bitis_tarihi);

  useEffect(() => {
    if (type !== 'terminate') return;
    const ctrl = new AbortController();
    setImpactLoading(true);
    fetchSozlesmeFesihEtkisi(item.id, ctrl.signal)
      .then((res) => {
        if (ctrl.signal.aborted) return;
        if (res.success && res.data) {
          setImpact(res.data);
          setCloseAssignment(res.data.matching_assignments.length > 0);
          setDeactivatePersonel(false);
        }
      })
      .catch(() => {
        // Etki özeti yüklenemese de temel fesih işlemi çalışabilir.
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setImpactLoading(false);
      });
    return () => ctrl.abort();
  }, [item.id, type]);

  const hasMatchingAssignment = Boolean(impact && impact.matching_assignments.length > 0);
  const deactivateDisabled = saving || !impact?.can_deactivate_personel || (hasMatchingAssignment && !closeAssignment);

  async function save() {
    if (saving) return;
    if (type === 'terminate' && (invalidDate || !reason.trim())) {
      setError('Sözleşme aralığında, gelecekte olmayan bir fesih tarihi ve gerekçe girin.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (type === 'delete') {
        const result = await deleteSozlesme(item.id);
        if (!result.success) {
          setError(result.error || 'İşlem tamamlanamadı.');
          return;
        }
        onSuccess('Sözleşme silindi.');
        return;
      }
      const result = await changeSozlesmeDurum(
        item.id,
        targetStatus[type],
        type === 'terminate'
          ? {
              fesih_tarihi: terminationDate,
              fesih_sebebi: reason.trim(),
              gorevlendirmeyi_kapat: hasMatchingAssignment ? closeAssignment : false,
              personeli_pasife_al: !deactivateDisabled && deactivatePersonel,
            }
          : undefined,
      );
      if (!result.success) {
        setError(result.error || 'İşlem tamamlanamadı.');
        return;
      }
      if (type === 'terminate') {
        const meta: FesihMeta | undefined = result.meta;
        if (meta?.uyari) {
          onSuccess(meta.uyari, 'warning');
          return;
        }
        const parts = ['Sözleşme feshedildi'];
        if (meta?.kapatilan_gorevlendirme_sayisi) {
          parts.push(`${meta.kapatilan_gorevlendirme_sayisi} görevlendirme kapatıldı`);
        }
        if (meta?.personel_pasife_alindi) {
          parts.push('personel pasife alındı');
        }
        const academicNote = meta && (meta.aktif_ders_plani_sayisi > 0 || meta.aktif_program_hucresi_sayisi > 0)
          ? ` (${meta.aktif_ders_plani_sayisi} ders planı ve ${meta.aktif_program_hucresi_sayisi} program hücresi mevcut; öğretmen atamalarını güncelleyin.)`
          : '.';
        onSuccess(`${parts.join(', ')}${academicNote}`, academicNote.length > 1 ? 'warning' : 'success');
        return;
      }
      const messages = {
        activate: 'Sözleşme aktifleştirildi.',
        pause: 'Sözleşme pasife alındı.',
      };
      onSuccess(messages[type]);
    } catch {
      setError('İşlem tamamlanamadı.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open title={actionTitles[type]} onCancel={() => { if (!saving) onClose(); }} onOk={save}
      cancelText="Vazgeç" okText={type === 'delete' ? 'Sil' : type === 'terminate' ? 'Feshet' : 'Onayla'}
      confirmLoading={saving} closable={!saving} keyboard={!saving} maskClosable={false}
      cancelButtonProps={{ disabled: saving }}
      okButtonProps={{ danger: dangerous, disabled: type === 'terminate' && (Boolean(invalidDate) || !reason.trim()) }}>
      <div className={styles.dialogBody}>
        <p><strong>{item.personel_ad}</strong>{item.sozlesme_no && ` · ${item.sozlesme_no}`}</p>
        {type === 'delete' && <p>Sözleşme kalıcı olarak silinecek.</p>}
        {type === 'terminate' && (
          <>
            <p>{fmtTarih(item.baslangic_tarihi)} – {fmtTarih(item.bitis_tarihi)}</p>
            <label htmlFor="contract-termination-date">Fesih tarihi</label>
            <AppDatePicker id="contract-termination-date" value={terminationDate} onChange={setTerminationDate} disableFuture disabled={saving} />
            <label htmlFor="contract-termination-reason">Fesih gerekçesi</label>
            <Input.TextArea id="contract-termination-reason" value={reason} onChange={(event) => setReason(event.target.value)} rows={3} disabled={saving} />
            {invalidDate && <p className={styles.warning}>Sözleşme aralığında bir tarih seçin.</p>}
            {impactLoading ? (
              <p className={styles.impactMeta}>Bağlı görevlendirme ve ders planları kontrol ediliyor…</p>
            ) : impact && (
              <div className={styles.impactBox}>
                {hasMatchingAssignment && (
                  <Checkbox
                    checked={closeAssignment}
                    disabled={saving}
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setCloseAssignment(checked);
                      if (!checked) setDeactivatePersonel(false);
                    }}
                  >
                    İlgili görevlendirmeyi de kapat ({impact.matching_assignments.map((g) => [g.rol_ad, g.brans_ad].filter(Boolean).join(' · ') || 'Görevlendirme').join(', ')})
                  </Checkbox>
                )}
                {impact.personel_aktif_mi ? (
                  <Checkbox
                    checked={!deactivateDisabled && deactivatePersonel}
                    disabled={deactivateDisabled}
                    onChange={(e) => setDeactivatePersonel(e.target.checked)}
                  >
                    Personeli pasife al{impact.has_user_account ? ' (giriş hesabı da kapanır)' : ''}
                  </Checkbox>
                ) : (
                  <p className={styles.impactMeta}>Bu personel zaten pasif durumda.</p>
                )}
                {impact.personel_aktif_mi && !impact.can_deactivate_personel && (
                  <p className={styles.impactMeta}>
                    Diğer aktif kayıtlar nedeniyle personel otomatik pasife alınamaz ({impact.other_active_contracts_count} diğer sözleşme, {impact.other_active_assignments_count} diğer görevlendirme).
                  </p>
                )}
                {(impact.active_lesson_plans_count > 0 || impact.active_grid_cells_count > 0) && (
                  <Alert
                    type="warning"
                    showIcon
                    message={`${impact.active_lesson_plans_count} aktif ders planı ve ${impact.active_grid_cells_count} program hücresi bağlı`}
                    description={(
                      <>
                        <span>Mevcut dersler silinmez; Akademik ekranda pasif/feshedilmiş uyarısıyla görünür ve yeni öğretmen atayabilirsiniz.</span>
                        {impact.active_lesson_plan_samples.length > 0 && (
                          <ul className={styles.impactPlans}>
                            {impact.active_lesson_plan_samples.map((pl) => (
                              <li key={pl.id}>{pl.sinif_ad} · {pl.ders_ad} ({pl.weekly_hours}s)</li>
                            ))}
                          </ul>
                        )}
                      </>
                    )}
                  />
                )}
              </div>
            )}
          </>
        )}
        {error && <Alert type="error" showIcon message={error} />}
      </div>
    </Modal>
  );
}
