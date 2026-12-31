'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Alert, Button, Dropdown, Input, Pagination, Tooltip } from 'antd';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import type { MenuProps } from 'antd';
import {
  CheckCircleOutlined, CloseCircleOutlined,
  DeleteOutlined, DownloadOutlined, EditOutlined, EyeOutlined,
  MoreOutlined, PauseCircleOutlined, ReloadOutlined, SearchOutlined,
} from '@ant-design/icons';
import {
  AlertTriangle, Building2, BarChart3, CheckCircle2, Clock, FileText, Pencil, Plus, Wallet,
} from 'lucide-react';
import '@/app/personel/personel-aura.css';
import { useKurum } from '@/lib/contexts/KurumContext';
import PortalSelect from '@/components/ui/PortalSelect';
import ContractActionDialog, { type ContractAction } from './components/ContractActionDialog';
import SozlesmePdfPreview from './components/SozlesmePdfPreview';
import {
  downloadSozlesmePdf,
  fetchSozlesmeler,
  fetchSozlesmeStats,
} from './services/api';
import type {
  SozlesmeListItem,
  SozlesmeStats,
  SozlesmeTuru,
} from './types';
import { DURUM_LABELS, SOZLESME_TURU_LABELS } from './types';
import { calcCalisilanGun, fmtTarih } from './lib/contractCalc';
import styles from './sozlesmeler.module.css';

const baseUrl = '/admin/personel/sozlesmeler';
const money = new Intl.NumberFormat('tr-TR', {
  style: 'currency', currency: 'TRY', minimumFractionDigits: 0, maximumFractionDigits: 2,
});
const isoToday = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Istanbul' });
const units: Record<string, string> = { SAAT_BASI: 'ders başı', DERS_BASI: 'ders başı', AYLIK_PAKET: 'aylık paket' };
const briefTypes: Record<SozlesmeTuru, string> = { KARMA: 'Karma', TAM_ZAMANLI: 'Tam zamanlı', DERS_UCRETLI: 'Ders ücretli' };
const MIX_ORDER: SozlesmeTuru[] = ['TAM_ZAMANLI', 'KARMA', 'DERS_UCRETLI'];

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 1).toLocaleUpperCase('tr-TR');
  return (
    parts[0].slice(0, 1).toLocaleUpperCase('tr-TR') +
    parts[parts.length - 1].slice(0, 1).toLocaleUpperCase('tr-TR')
  );
}

function contractProgress(startIso: string | null, endIso: string | null, todayIso: string): {
  pct: number;
  remaining: number;
  isExpired: boolean;
  endsSoon: boolean;
  state: 'normal' | 'warn' | 'expired' | 'muted';
} {
  if (!startIso || !endIso) {
    return { pct: 0, remaining: 999, isExpired: false, endsSoon: false, state: 'muted' };
  }
  const total = Math.max(1, calcCalisilanGun(startIso, endIso));
  const remaining = calcCalisilanGun(todayIso, endIso) - 1;
  const elapsed = total - Math.max(0, remaining);
  const pct = Math.max(0, Math.min(100, Math.round((elapsed / total) * 100)));
  const isExpired = endIso < todayIso;
  const endsSoon = !isExpired && remaining >= 0 && remaining <= 30;
  return {
    pct: isExpired ? 100 : pct,
    remaining,
    isExpired,
    endsSoon,
    state: isExpired ? 'expired' : endsSoon ? 'warn' : 'normal',
  };
}

export default function SozlesmelerClient() {
  const { activeKurum, activeSube, activeEgitimYili, initialized, loading, error } = useKurum();
  if (!initialized || loading) return <PageLoadingCard label="Sözleşmeler yükleniyor…" />;
  if (error) return <Alert type="error" showIcon message={error} />;
  if (!activeKurum || !activeSube) {
    return <Alert type="info" showIcon message="Sözleşmeleri görmek için kurum ve şube seçin." />;
  }

  const year = activeEgitimYili ? `${activeEgitimYili.baslangic_yil}–${activeEgitimYili.bitis_yil}` : '';
  return (
    <ContractList
      key={`${activeKurum.id}:${activeSube.id}:${activeEgitimYili?.id}`}
      branch={activeSube.ad}
      year={year}
    />
  );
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

  const today = isoToday.format(new Date());

  const sorted = useMemo(() => {
    if (sort === 'person') return [...records].sort((a, b) => a.personel_ad.localeCompare(b.personel_ad, 'tr'));
    if (sort === 'end') return [...records].sort((a, b) => (a.bitis_tarihi ?? '9999').localeCompare(b.bitis_tarihi ?? '9999'));
    return records;
  }, [records, sort]);

  const riskCounts = useMemo(() => {
    let expired = 0;
    let soon = 0;
    for (const item of records) {
      if (item.durum !== 'AKTIF' || !item.bitis_tarihi) continue;
      const p = contractProgress(item.baslangic_tarihi, item.bitis_tarihi, today);
      if (p.isExpired) expired += 1;
      else if (p.endsSoon) soon += 1;
    }
    return { expired, soon };
  }, [records, today]);

  const mixStats = useMemo(() => {
    const fromApi = stats?.tur_dagilimi;
    const counts: Record<SozlesmeTuru, number> = {
      TAM_ZAMANLI: fromApi?.TAM_ZAMANLI ?? 0,
      KARMA: fromApi?.KARMA ?? 0,
      DERS_UCRETLI: fromApi?.DERS_UCRETLI ?? 0,
    };
    const apiTotal = counts.TAM_ZAMANLI + counts.KARMA + counts.DERS_UCRETLI;
    if (apiTotal === 0 && records.length > 0 && !status && !type && !search) {
      for (const r of records) counts[r.sozlesme_turu] = (counts[r.sozlesme_turu] || 0) + 1;
    }
    const total = counts.TAM_ZAMANLI + counts.KARMA + counts.DERS_UCRETLI;
    return { counts, total };
  }, [stats?.tur_dagilimi, records, status, type, search]);

  const filtered = Boolean(query.trim() || status || type);
  const shown = sorted.slice((page - 1) * pageSize, page * pageSize);
  const avgPlan = stats && stats.aktif > 0 ? stats.aktif_net_plan_toplami / stats.aktif : 0;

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
        {
          key: 'download',
          icon: <DownloadOutlined />,
          label: downloadingId === item.id ? 'PDF hazırlanıyor…' : 'PDF indir',
          disabled: downloadingId !== null,
        },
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
        if (key === 'activate' || key === 'pause' || key === 'terminate' || key === 'delete') {
          setAction({ item, type: key });
        }
      },
    };
  }

  return (
    <div className={`${styles.page} prs-page`}>
      {/* ── Aura Tek Kart Header (Planlama ile aynı yapı) ── */}
      <header className={styles.hero}>
        <div className={styles.heroTop}>
          <div className={styles.heroLeft}>
            <div className={styles.heroIcon} aria-hidden="true">
              <FileText size={21} />
            </div>
            <div className={styles.heroText}>
              <nav className={styles.crumbs} aria-label="Sayfa yolu">
                <Link href="/dashboard">Ana Sayfa</Link>
                <span aria-hidden="true">/</span>
                <Link href="/personel">Personel</Link>
                <span aria-hidden="true">/</span>
                <span>Sözleşmeler</span>
              </nav>
              <h1 className={styles.title}>Personel Sözleşmeleri</h1>
            </div>
          </div>

          <div className={styles.heroActions}>
            <nav className={styles.subNav} aria-label="Bordro ve raporlar">
              <Link href={`${baseUrl}/puantaj`} className={styles.subNavLink}>
                <Wallet size={14} aria-hidden="true" />
                <span>Maaş Bordrosu</span>
              </Link>
              <Link href={`${baseUrl}/odeme-onay`} className={styles.subNavLink}>
                <CheckCircle2 size={14} aria-hidden="true" />
                <span>Ödeme Onayı</span>
              </Link>
              <Link href={`${baseUrl}/rapor`} className={styles.subNavLink}>
                <BarChart3 size={14} aria-hidden="true" />
                <span>Raporlar</span>
              </Link>
            </nav>

            <Link href={`${baseUrl}/yeni`} className={styles.primaryBtn}>
              <Plus size={16} aria-hidden="true" />
              <span>Yeni Sözleşme</span>
            </Link>
          </div>
        </div>

        <div className={styles.heroPills} role="group" aria-label="Sözleşme özeti">
          <div className={styles.summaryGroup}>
            {[
              { label: 'toplam', value: stats?.toplam, tone: 'blue', icon: FileText },
              { label: 'aktif', value: stats?.aktif, tone: 'good', icon: CheckCircle2 },
              { label: 'taslak', value: stats?.taslak, tone: 'muted', icon: Clock },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <span key={item.label} className={styles.heroPill} data-tone={item.tone}>
                  <span className={styles.pillTop}>
                    <Icon size={13} aria-hidden="true" />
                    <strong>{item.value ?? '—'}</strong>
                  </span>
                  <span className={styles.pillLabel}>{item.label}</span>
                </span>
              );
            })}
          </div>

          <span
            className={`${styles.heroPill} ${styles.summaryNet}`}
            data-tone="blue"
            title={
              stats && stats.aktif > 0
                ? `${stats.aktif} aktif sözleşme · ortalama ${money.format(avgPlan)}`
                : undefined
            }
          >
            <span className={styles.netLead}>
              <Wallet size={13} aria-hidden="true" />
              <span className={styles.netLabel}>net plan</span>
            </span>
            <strong className={styles.netVal}>{stats ? money.format(stats.aktif_net_plan_toplami) : '—'}</strong>
          </span>

          <div className={styles.summaryGroup}>
            {MIX_ORDER.map((k) => (
              <span key={k} className={styles.heroPill}>
                <span className={styles.pillTop}>
                  <span className={styles.mixDot} data-type={k} aria-hidden="true" />
                  <strong>{mixStats.total > 0 ? mixStats.counts[k] : '—'}</strong>
                </span>
                <span className={styles.pillLabel}>{briefTypes[k]}</span>
              </span>
            ))}
          </div>

          <div className={styles.summaryFoot}>
            {riskCounts.expired > 0 && (
              <button
                type="button"
                className={`${styles.heroPill} ${styles.heroPillBtn}`}
                data-tone="danger"
                onClick={() => { setStatus('AKTIF'); setSort('end'); }}
              >
                <AlertTriangle size={13} aria-hidden="true" />
                <strong>{riskCounts.expired}</strong>
                <span>süresi geçti</span>
              </button>
            )}
            {riskCounts.soon > 0 && (
              <button
                type="button"
                className={`${styles.heroPill} ${styles.heroPillBtn}`}
                data-tone="warn"
                onClick={() => { setStatus('AKTIF'); setSort('end'); }}
              >
                <Clock size={13} aria-hidden="true" />
                <strong>{riskCounts.soon}</strong>
                <span>yaklaşan bitiş</span>
              </button>
            )}
            {!loading && riskCounts.expired === 0 && riskCounts.soon === 0 && (
              <span className={`${styles.heroPill} ${styles.riskPill}`} data-tone="good" title="Yaklaşan yenileme riski yok">
                <CheckCircle2 size={13} aria-hidden="true" />
                <span>Risk yok</span>
              </span>
            )}

            {allYears && (
              <span className={styles.heroPill} data-tone="cyan">
                <Building2 size={13} aria-hidden="true" />
                <strong>Tüm yıllar</strong>
              </span>
            )}
          </div>
        </div>
      </header>

      {notice && (
        <Alert type={notice.type} showIcon closable onClose={() => setNotice(null)} message={notice.text} />
      )}
      {statsError && !loadError && (
        <Alert
          type="warning"
          showIcon
          message={statsError}
          action={<Button size="small" onClick={() => setRefresh((n) => n + 1)}>Yenile</Button>}
        />
      )}

      {/* ── Sözleşme Defteri ── */}
      <section className={styles.panel} aria-label="Sözleşme listesi">
        <div className={styles.toolbar}>
          <Input
            className={styles.search}
            allowClear
            prefix={<SearchOutlined />}
            aria-label="Personel veya sözleşme numarası ara"
            placeholder="Personel veya sözleşme no ara"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className={styles.filters}>
            <div className={styles.filterPair}>
              <PortalSelect
                className={styles.filterSelect}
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
                className={styles.filterSelect}
                ariaLabel="Çalışma tipi"
                size="sm"
                value={type}
                onChange={(val) => setType(val)}
                options={[
                  { value: '', label: 'Tüm çalışma tipleri' },
                  ...Object.entries(SOZLESME_TURU_LABELS).map(([value, label]) => ({ value, label })),
                ]}
              />
            </div>
            <div className={styles.filterUtils}>
              <PortalSelect
                className={styles.filterSelect}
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
              <label className={styles.yearToggle}>
                <input
                  type="checkbox"
                  checked={allYears}
                  onChange={(event) => setAllYears(event.target.checked)}
                />
                Tüm yıllar
              </label>
              <Button
                className={styles.iconBtn}
                icon={<ReloadOutlined />}
                aria-label="Listeyi yenile"
                onClick={() => setRefresh((n) => n + 1)}
                disabled={loading}
              />
            </div>
          </div>
        </div>

        {!loading && !loadError && (
          <div className={styles.resultsBar}>
            <span role="status">{sorted.length} sözleşme</span>
            <div className={styles.activeChips}>
              {status && (
                <span className={styles.filterChip}>{DURUM_LABELS[status as keyof typeof DURUM_LABELS] || status}</span>
              )}
              {type && (
                <span className={styles.filterChip}>{briefTypes[type as SozlesmeTuru] || type}</span>
              )}
              {filtered && (
                <button type="button" className={styles.clearBtn} onClick={resetFilters}>
                  Filtreleri temizle
                </button>
              )}
            </div>
          </div>
        )}

        {loading ? (
          <div className={styles.skeletonList} role="status" aria-label="Sözleşmeler yükleniyor">
            {Array.from({ length: 5 }).map((_, i) => (
              <div className={styles.skeletonRow} key={i}>
                <div className={`${styles.skel} ${styles.skelAvatar}`} />
                <div style={{ display: 'grid', gap: 6 }}>
                  <div className={styles.skel} style={{ width: '42%' }} />
                  <div className={styles.skel} style={{ width: '28%', height: 11 }} />
                </div>
                <div className={styles.skel} style={{ width: '100%' }} />
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div className={styles.placeholder}>
            <Alert
              type="error"
              showIcon
              message={loadError}
              action={<Button onClick={() => setRefresh((n) => n + 1)}>Tekrar dene</Button>}
            />
          </div>
        ) : shown.length ? (
          <>
            <div className={`${styles.row} ${styles.head}`} aria-hidden="true">
              <span>Personel</span>
              <span>Durum</span>
              <span>Sözleşme dönemi</span>
              <span>Ücret</span>
              <span>İşlem</span>
            </div>
            <ul className={styles.records}>
              {shown.map((item) => {
                const progress = contractProgress(item.baslangic_tarihi, item.bitis_tarihi, today);
                const isExpired = item.durum === 'AKTIF' && progress.isExpired;
                const endsSoon = item.durum === 'AKTIF' && progress.endsSoon;
                const barState = item.durum === 'AKTIF' ? progress.state : 'muted';
                const subtitle = [item.brans_snapshot, item.gorev_snapshot]
                  .filter(Boolean)
                  .join(' · ');

                return (
                  <li className={styles.row} key={item.id}>
                    <div className={styles.person}>
                      <span className={styles.avatar} data-type={item.sozlesme_turu} aria-hidden="true">
                        {item.personel_foto ? <img src={item.personel_foto} alt="" /> : getInitials(item.personel_ad)}
                      </span>
                      <div className={styles.personText}>
                        <Link href={`${baseUrl}/${item.id}`} className={styles.name}>
                          {item.personel_ad}
                        </Link>
                        {subtitle && <span className={styles.rowMeta}>{subtitle}</span>}
                      </div>
                    </div>

                    <div className={styles.metaBand}>
                      <div className={styles.statusCell}>
                        <span className={styles.badge} data-status={item.durum}>
                          {DURUM_LABELS[item.durum]}
                        </span>
                        <span className={styles.rowMeta}>{briefTypes[item.sozlesme_turu]}</span>
                      </div>

                      <ContractPay item={item} />
                    </div>

                    <div className={styles.periodCell}>
                      <span className={styles.periodDates}>
                        {fmtTarih(item.baslangic_tarihi)} – {fmtTarih(item.bitis_tarihi)}
                      </span>
                      {item.baslangic_tarihi && item.bitis_tarihi && (
                        <div className={styles.timelineTrack} aria-hidden="true">
                          <div
                            className={styles.timelineFill}
                            data-state={barState}
                            style={{ width: `${progress.pct}%` }}
                          />
                        </div>
                      )}
                      <div className={styles.periodFoot}>
                        {allYears && <span>{item.egitim_yili_display} eğitim yılı</span>}
                        {isExpired && <span className={styles.expired}>Süresi geçti</span>}
                        {endsSoon && (
                          <span className={styles.warning}>
                            {progress.remaining === 0 ? 'Bugün bitiyor' : `${progress.remaining} gün kaldı`}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className={styles.rowActions}>
                      <Tooltip title="PDF önizle">
                        <Button
                          className={styles.quickAction}
                          icon={<EyeOutlined />}
                          aria-label={`${item.personel_ad} PDF önizle`}
                          onClick={() => setPreviewId(item.id)}
                        />
                      </Tooltip>
                      <Tooltip title="Düzenle">
                        <Button
                          className={styles.quickAction}
                          icon={<Pencil size={14} aria-hidden="true" />}
                          aria-label={`${item.personel_ad} düzenle`}
                          onClick={() => router.push(`${baseUrl}/${item.id}/duzenle`)}
                        />
                      </Tooltip>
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
                <Pagination
                  current={page}
                  pageSize={pageSize}
                  total={sorted.length}
                  pageSizeOptions={[20, 40, 80]}
                  showSizeChanger
                  showLessItems
                  onChange={(next, size) => {
                    setPage(size === pageSize ? next : 1);
                    setPageSize(size);
                  }}
                  locale={{ items_per_page: '/ sayfa', prev_page: 'Önceki sayfa', next_page: 'Sonraki sayfa' }}
                />
              </div>
            )}
          </>
        ) : (
          <div className={styles.placeholder}>
            <div className={styles.emptyIcon} aria-hidden="true">
              <FileText size={24} />
            </div>
            <p className={styles.emptyTitle}>
              {filtered ? 'Filtrelere uygun sözleşme bulunamadı.' : 'Bu kapsamda sözleşme bulunmuyor.'}
            </p>
            <p className={styles.emptyDesc}>
              {filtered
                ? 'Arama terimini genişletin veya seçili durum/tür filtrelerini temizleyin.'
                : 'Personel için ilk sözleşmeyi oluşturarak aylık maaş planı ve bordro takibini başlatabilirsiniz.'}
            </p>
            {filtered ? (
              <Button onClick={resetFilters}>Filtreleri temizle</Button>
            ) : (
              <Link href={`${baseUrl}/yeni`} className={styles.primaryBtn}>
                <Plus size={15} aria-hidden="true" />
                <span>Yeni Sözleşme</span>
              </Link>
            )}
          </div>
        )}
      </section>

      {previewId !== null && <SozlesmePdfPreview id={previewId} onClose={() => setPreviewId(null)} />}
      {action && (
        <ContractActionDialog
          action={action}
          today={today}
          onClose={() => setAction(null)}
          onSuccess={(text, noticeType = 'success') => {
            setAction(null);
            setNotice({ type: noticeType, text });
            setRefresh((n) => n + 1);
          }}
        />
      )}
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
      {showSalary && (
        <strong>{low !== high ? `${money.format(low)} – ${money.format(high)}` : money.format(low)}</strong>
      )}
      {showSalary && (
        <small>
          {low !== high ? 'Net plan aralığı' : 'Net maaş'}
          {item.plan_donem_sayisi > 0 && ` · ${item.plan_donem_sayisi} dönem`}
        </small>
      )}
      {hasLesson && (
        <small>
          {rate > 0
            ? `${money.format(rate)} ${unit || 'birim ders ücreti'}`
            : item.brans_tarifesi_var
              ? 'Branşa özel ders tarifesi'
              : 'Ders ücreti tanımlı değil'}
        </small>
      )}
    </div>
  );
}
