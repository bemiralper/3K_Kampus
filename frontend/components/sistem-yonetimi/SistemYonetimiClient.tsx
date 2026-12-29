'use client';

import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Play,
  RefreshCw,
  Search,
  Server,
  ShieldAlert,
  X,
} from 'lucide-react';
import PortalSelect from '@/components/ui/PortalSelect';
import {
  controlService,
  fetchAudit,
  fetchDashboard,
  fetchErrorDetail,
  fetchErrors,
  fetchHealth,
  fetchJobRun,
  fetchJobs,
  fetchLogSources,
  fetchLogs,
  fetchMaintenance,
  fetchPerformance,
  fetchServices,
  fetchSettings,
  fetchStorage,
  fetchTimeline,
  formatBytes,
  formatUptime,
  patchError,
  runJob,
  setMaintenanceMode,
  updateSettings,
  type AlertItem,
  type AuditItem,
  type DashboardData,
  type ErrorItem,
  type HealthItem,
  type JobItem,
  type JobRun,
  type LogLine,
  type LogSource,
  type MaintenanceStatus,
  type ServiceItem,
  type SettingsData,
  type TimelineItem,
} from '@/lib/sistem-yonetimi-api';
import './sistem-yonetimi.css';

type TabKey =
  | 'overview'
  | 'health'
  | 'services'
  | 'logs'
  | 'errors'
  | 'jobs'
  | 'audit'
  | 'performance'
  | 'storage'
  | 'timeline'
  | 'settings';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'overview', label: 'Genel Durum' },
  { key: 'health', label: 'Sistem Sağlığı' },
  { key: 'services', label: 'Servisler' },
  { key: 'logs', label: 'Log Merkezi' },
  { key: 'errors', label: 'Hata Merkezi' },
  { key: 'jobs', label: 'Arka Plan Görevleri' },
  { key: 'audit', label: 'Audit Log' },
  { key: 'performance', label: 'Performans' },
  { key: 'storage', label: 'Depolama' },
  { key: 'timeline', label: 'Günlükler' },
  { key: 'settings', label: 'Ayarlar' },
];

const STATUS_LABELS: Record<string, string> = {
  up: 'Çalışıyor',
  warn: 'Uyarı',
  down: 'Hata',
  stopped: 'Durduruldu',
  unknown: 'Bilinmiyor',
  completed: 'Tamamlandı',
  running: 'Çalışıyor',
  failed: 'Başarısız',
  pending: 'Bekliyor',
  open: 'Açık',
  resolved: 'Çözüldü',
  ignored: 'Yok sayıldı',
};

const ERROR_STATUS_OPTIONS = [
  { value: 'open', label: 'Açık hatalar' },
  { value: 'resolved', label: 'Çözülenler' },
  { value: 'ignored', label: 'Yok sayılanlar' },
  { value: 'all', label: 'Tüm durumlar' },
];

const TIMELINE_CATEGORY_OPTIONS = [
  { value: 'all', label: 'Tüm kategoriler' },
  { value: 'system', label: 'Sistem' },
  { value: 'job', label: 'Görevler' },
  { value: 'backup', label: 'Yedekleme' },
  { value: 'auth', label: 'Giriş / Yetki' },
  { value: 'comm', label: 'İletişim' },
  { value: 'finans', label: 'Finans' },
];

const LOG_LEVEL_OPTIONS = [
  { value: '', label: 'Tüm seviyeler' },
  { value: 'DEBUG', label: 'DEBUG' },
  { value: 'INFO', label: 'INFO' },
  { value: 'WARNING', label: 'WARNING' },
  { value: 'ERROR', label: 'ERROR' },
  { value: 'CRITICAL', label: 'CRITICAL' },
];

const PAGE_SIZE_LIST = 25;
const PAGE_SIZE_TIMELINE = 30;

type ConfirmModalState = {
  title: string;
  description: string;
  confirmLabel: string;
  variant: 'primary' | 'danger' | 'warning';
  requireText?: string;
  onConfirm: () => Promise<void>;
};

function cls(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

function formatDate(value?: string | null) {
  if (!value) return '-';
  return new Date(value).toLocaleString('tr-TR');
}

function statusTone(status?: string) {
  if (status === 'up' || status === 'completed' || status === 'success') return 'success';
  if (status === 'down' || status === 'failed' || status === 'critical') return 'danger';
  if (status === 'warn' || status === 'warning' || status === 'running') return 'warning';
  return 'neutral';
}

export default function SistemYonetimiClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabFromUrl = searchParams.get('tab') as TabKey | null;
  const initialTab = TABS.some((t) => t.key === tabFromUrl) ? (tabFromUrl as TabKey) : 'overview';

  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [notice, setNotice] = useState<{ type: 'success' | 'error' | 'info'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmModalState | null>(null);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [health, setHealth] = useState<HealthItem[]>([]);
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [opsEnabled, setOpsEnabled] = useState(false);

  // Logs
  const [logSources, setLogSources] = useState<LogSource[]>([]);
  const [logSource, setLogSource] = useState('django');
  const [logQuery, setLogQuery] = useState('');
  const [logLevels, setLogLevels] = useState('');
  const [logLines, setLogLines] = useState<LogLine[]>([]);
  const [liveLogs, setLiveLogs] = useState(false);
  const logReqSeq = useRef(0);

  // Errors (search + filter + pagination)
  const [errors, setErrors] = useState<ErrorItem[]>([]);
  const [errorTotal, setErrorTotal] = useState(0);
  const [errorStatus, setErrorStatus] = useState('open');
  const [errorQuery, setErrorQuery] = useState('');
  const [errorPage, setErrorPage] = useState(1);
  const [selectedError, setSelectedError] = useState<ErrorItem | null>(null);
  const errorReqSeq = useRef(0);

  // Jobs
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [activeRun, setActiveRun] = useState<JobRun | null>(null);

  // Audit (search + module filter + pagination)
  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditModules, setAuditModules] = useState<string[]>([]);
  const [auditModule, setAuditModule] = useState('');
  const [auditQuery, setAuditQuery] = useState('');
  const [auditPage, setAuditPage] = useState(1);
  const auditReqSeq = useRef(0);

  // Timeline (search + category filter + pagination)
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [timelineTotal, setTimelineTotal] = useState(0);
  const [timelineCategory, setTimelineCategory] = useState('all');
  const [timelineQuery, setTimelineQuery] = useState('');
  const [timelinePage, setTimelinePage] = useState(1);
  const timelineReqSeq = useRef(0);

  // Performance / Storage / Settings
  const [perfRange, setPerfRange] = useState('1h');
  const [perf, setPerf] = useState<{ points: Array<Record<string, number | string>>; live: Record<string, unknown> } | null>(null);
  const [storage, setStorage] = useState<Awaited<ReturnType<typeof fetchStorage>>['data'] | null>(null);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [maintenance, setMaintenance] = useState<MaintenanceStatus | null>(null);

  const switchTab = (tab: TabKey) => {
    setActiveTab(tab);
    setNotice(null);
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', tab);
    router.replace(`${pathname}?${params.toString()}`, { scroll: false });
  };

  const loadLogs = useCallback(async () => {
    const seq = ++logReqSeq.current;
    const res = await fetchLogs({ source: logSource, q: logQuery, levels: logLevels, max_lines: 250 });
    if (seq !== logReqSeq.current) return;
    if (res.success && res.data) {
      setLogLines(res.data.lines || []);
      if (res.data.error) setNotice({ type: 'error', text: res.data.error });
    } else {
      setLogLines([]);
      setNotice({ type: 'error', text: res.error || 'Loglar yüklenemedi.' });
    }
  }, [logSource, logQuery, logLevels]);

  const loadErrors = useCallback(async () => {
    const seq = ++errorReqSeq.current;
    const res = await fetchErrors({
      status: errorStatus,
      q: errorQuery.trim(),
      page: errorPage,
      page_size: PAGE_SIZE_LIST,
    });
    if (seq !== errorReqSeq.current) return null;
    if (res.success && res.data) {
      setErrors(res.data.items);
      setErrorTotal(res.data.total);
      return null;
    }
    return res.error || 'Hatalar yüklenemedi.';
  }, [errorStatus, errorQuery, errorPage]);

  const loadAudit = useCallback(async () => {
    const seq = ++auditReqSeq.current;
    const res = await fetchAudit({
      module: auditModule,
      q: auditQuery.trim(),
      page: auditPage,
      page_size: PAGE_SIZE_LIST,
    });
    if (seq !== auditReqSeq.current) return null;
    if (res.success && res.data) {
      setAudit(res.data.items);
      setAuditTotal(res.data.total);
      if (res.data.modules) setAuditModules(res.data.modules);
      return null;
    }
    return res.error || 'Audit log yüklenemedi.';
  }, [auditModule, auditQuery, auditPage]);

  const loadTimeline = useCallback(async () => {
    const seq = ++timelineReqSeq.current;
    const res = await fetchTimeline({
      category: timelineCategory === 'all' ? '' : timelineCategory,
      q: timelineQuery.trim(),
      page: timelinePage,
      page_size: PAGE_SIZE_TIMELINE,
    });
    if (seq !== timelineReqSeq.current) return null;
    if (res.success && res.data) {
      setTimeline(res.data.items);
      setTimelineTotal(res.data.total);
      return null;
    }
    return res.error || 'Günlükler yüklenemedi.';
  }, [timelineCategory, timelineQuery, timelinePage]);

  const loadOverview = useCallback(async () => {
    const res = await fetchDashboard();
    if (res.success && res.data) {
      setDashboard(res.data);
      setAlerts(res.data.alerts || []);
      return null;
    }
    return res.error || 'Genel durum yüklenemedi.';
  }, []);

  const loadTabData = useCallback(async (tab: TabKey) => {
    if (tab === 'overview') return loadOverview();
    if (tab === 'health') {
      const res = await fetchHealth();
      if (res.success && res.data) {
        setHealth(res.data.items);
        setAlerts(res.data.alerts || []);
        return null;
      }
      return res.error || 'Sağlık verisi yüklenemedi.';
    }
    if (tab === 'services') {
      const res = await fetchServices();
      if (res.success && res.data) {
        setServices(res.data.items);
        setOpsEnabled(Boolean(res.data.ops_enabled));
        return null;
      }
      return res.error || 'Servisler yüklenemedi.';
    }
    if (tab === 'logs' || tab === 'errors' || tab === 'audit' || tab === 'timeline') {
      return null;
    }
    if (tab === 'jobs') {
      const res = await fetchJobs();
      if (res.success && res.data) {
        setJobs(res.data.items);
        return null;
      }
      return res.error || 'Görevler yüklenemedi.';
    }
    if (tab === 'performance') {
      const res = await fetchPerformance(perfRange);
      if (res.success && res.data) {
        setPerf({ points: res.data.points, live: res.data.live });
        return null;
      }
      return res.error || 'Performans verisi yüklenemedi.';
    }
    if (tab === 'storage') {
      const res = await fetchStorage();
      if (res.success && res.data) {
        setStorage(res.data);
        return null;
      }
      return res.error || 'Depolama verisi yüklenemedi.';
    }
    if (tab === 'settings') {
      const [settingsRes, maintenanceRes] = await Promise.all([fetchSettings(), fetchMaintenance()]);
      if (settingsRes.success && settingsRes.data) setSettings(settingsRes.data);
      if (maintenanceRes.success && maintenanceRes.data) setMaintenance(maintenanceRes.data);
      if (settingsRes.success && settingsRes.data) return null;
      return settingsRes.error || 'Ayarlar yüklenemedi.';
    }
    return null;
  }, [loadOverview, perfRange]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const err = await loadTabData(activeTab);
      if (!cancelled) {
        if (err) setNotice({ type: 'error', text: err });
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, loadTabData]);

  useEffect(() => {
    if (activeTab !== 'logs') return;
    let cancelled = false;
    void (async () => {
      const src = await fetchLogSources();
      if (!cancelled && src.success && src.data) setLogSources(src.data.items);
      if (!cancelled) await loadLogs();
    })();
    return () => {
      cancelled = true;
    };
  }, [activeTab, loadLogs]);

  useEffect(() => {
    if (activeTab !== 'errors') return;
    const t = window.setTimeout(() => {
      void loadErrors().then((err) => {
        if (err) setNotice({ type: 'error', text: err });
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [activeTab, loadErrors]);

  useEffect(() => {
    if (activeTab !== 'audit') return;
    const t = window.setTimeout(() => {
      void loadAudit().then((err) => {
        if (err) setNotice({ type: 'error', text: err });
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [activeTab, loadAudit]);

  useEffect(() => {
    if (activeTab !== 'timeline') return;
    const t = window.setTimeout(() => {
      void loadTimeline().then((err) => {
        if (err) setNotice({ type: 'error', text: err });
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [activeTab, loadTimeline]);

  useEffect(() => {
    if (tabFromUrl && TABS.some((t) => t.key === tabFromUrl) && tabFromUrl !== activeTab) {
      setActiveTab(tabFromUrl);
    }
  }, [tabFromUrl, activeTab]);

  const pollMs = Math.max(5, dashboard?.poll_interval_sec || 20) * 1000;
  useEffect(() => {
    if (activeTab !== 'overview' && activeTab !== 'health' && activeTab !== 'services') return;
    const id = window.setInterval(() => {
      void loadTabData(activeTab);
    }, pollMs);
    return () => window.clearInterval(id);
  }, [activeTab, loadTabData, pollMs]);

  useEffect(() => {
    if (!liveLogs || activeTab !== 'logs') return;
    const id = window.setInterval(() => {
      void loadLogs();
    }, 2500);
    return () => window.clearInterval(id);
  }, [activeTab, liveLogs, loadLogs]);

  useEffect(() => {
    if (!activeRun || ['completed', 'failed'].includes(activeRun.status)) return;
    const id = window.setInterval(async () => {
      const res = await fetchJobRun(activeRun.id);
      if (res.success && res.data?.run) {
        setActiveRun(res.data.run);
        if (['completed', 'failed'].includes(res.data.run.status)) void loadTabData('jobs');
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [activeRun, loadTabData]);

  const handleServiceAction = (code: string, label: string, action: 'start' | 'stop' | 'restart') => {
    const meta = {
      start: { confirm: 'BASLAT', verb: 'Başlat', variant: 'primary' as const },
      stop: { confirm: 'DURDUR', verb: 'Durdur', variant: 'danger' as const },
      restart: { confirm: 'YENIDEN_BASLAT', verb: 'Yeniden Başlat', variant: 'warning' as const },
    }[action];
    setConfirmState({
      title: `${label} — ${meta.verb}`,
      description: `Bu işlem sistem servisini doğrudan etkiler. Onaylamak için aşağıya ${meta.confirm} yazın.`,
      confirmLabel: meta.verb,
      variant: meta.variant,
      requireText: meta.confirm,
      onConfirm: async () => {
        setBusy(`svc-${code}-${action}`);
        const res = await controlService(code, action, meta.confirm);
        setBusy(null);
        if (res.success) {
          setNotice({ type: 'success', text: `${label} → ${meta.verb} tamamlandı.` });
          void loadTabData('services');
        } else {
          setNotice({ type: 'error', text: res.error || 'İşlem başarısız.' });
        }
      },
    });
  };

  const handleRunJob = (job: JobItem) => {
    setConfirmState({
      title: 'Görevi Şimdi Çalıştır',
      description: `"${job.label}" (${job.command}) görevi arka planda başlatılacak. Devam etmek istiyor musunuz?`,
      confirmLabel: 'Çalıştır',
      variant: 'primary',
      onConfirm: async () => {
        setBusy(`job-${job.code}`);
        const res = await runJob(job.code);
        setBusy(null);
        if (res.success && res.data?.run) {
          setActiveRun(res.data.run);
          setNotice({ type: 'success', text: 'Görev başlatıldı.' });
          void loadTabData('jobs');
        } else {
          setNotice({ type: 'error', text: res.error || 'Görev başlatılamadı.' });
        }
      },
    });
  };

  const handleSaveSettings = async () => {
    if (!settings) return;
    setBusy('settings');
    const res = await updateSettings(settings);
    setBusy(null);
    if (res.success && res.data?.settings) {
      setSettings(res.data.settings);
      setNotice({ type: 'success', text: 'Ayarlar kaydedildi.' });
    } else {
      setNotice({ type: 'error', text: res.error || 'Ayarlar kaydedilemedi.' });
    }
  };

  const handleMaintenanceToggle = (enabled: boolean) => {
    const confirmText = enabled ? 'BAKIM_AC' : 'BAKIM_KAPAT';
    setConfirmState({
      title: enabled ? 'Bakım Modunu Aç' : 'Bakım Modunu Kapat',
      description: enabled
        ? `Ziyaretçiler "Sistem güncelleniyor" sayfasını görecektir. Onaylamak için aşağıya ${confirmText} yazın.`
        : `Site tekrar ziyaretçilere açılacaktır. Onaylamak için aşağıya ${confirmText} yazın.`,
      confirmLabel: enabled ? 'Bakım Modunu Aç' : 'Bakım Modunu Kapat',
      variant: enabled ? 'danger' : 'primary',
      requireText: confirmText,
      onConfirm: async () => {
        setBusy('maintenance');
        const res = await setMaintenanceMode(enabled, confirmText);
        setBusy(null);
        if (res.success && res.data) {
          setMaintenance(res.data);
          setNotice({
            type: 'success',
            text: enabled ? 'Bakım modu açıldı.' : 'Bakım modu kapatıldı.',
          });
          if (activeTab === 'overview') void loadTabData('overview');
        } else {
          setNotice({ type: 'error', text: res.error || 'Bakım modu değiştirilemedi.' });
        }
      },
    });
  };

  const spark = useMemo(() => {
    const pts = perf?.points || [];
    const take = pts.slice(-40);
    const series = (key: string) => take.map((p) => Number(p[key] || 0));
    return {
      cpu: series('cpu'),
      ram: series('ram'),
      disk: series('disk'),
      pg: series('pg'),
    };
  }, [perf]);

  const logSourceOptions = useMemo(
    () => logSources.map((s) => ({ value: s.code, label: `${s.label}${s.exists ? '' : ' (yok)'}` })),
    [logSources],
  );

  const auditModuleOptions = useMemo(
    () => [
      { value: '', label: 'Tüm modüller' },
      ...auditModules.map((m) => ({ value: m, label: m })),
    ],
    [auditModules],
  );

  return (
    <div className="sistem-page">
      <header className="sistem-hero">
        <div className="sistem-hero-left">
          <div className="sistem-hero-icon" aria-hidden="true">
            <Server size={24} />
          </div>
          <div>
            <h1>Sistem Yönetimi</h1>
            <p>İzleme, tanılama ve yönetim merkezi</p>
          </div>
        </div>
      </header>

      {dashboard?.maintenance_mode?.enabled && (
        <div className="sistem-notice sistem-notice--error">
          <div>
            <strong>Bakım modu açık</strong>
            <div>Ziyaretçiler güncelleme sayfası görüyor. Deploy veya bakım işlemi bitince kapatın.</div>
          </div>
          <button className="sistem-btn" type="button" onClick={() => switchTab('settings')}>
            Ayarlara git
          </button>
        </div>
      )}

      {alerts.length > 0 && (
        <div className="sistem-notice sistem-notice--error">
          <div>
            <strong>{alerts.length} aktif uyarı</strong>
            <div>{alerts.slice(0, 3).map((a) => a.title).join(' · ')}</div>
          </div>
          <button className="sistem-btn" type="button" onClick={() => switchTab('health')}>
            Sağlığa git
          </button>
        </div>
      )}

      {notice && (
        <div
          role={notice.type === 'error' ? 'alert' : 'status'}
          className={cls('sistem-notice', `sistem-notice--${notice.type}`)}
        >
          <span>{notice.text}</span>
          <button className="sistem-btn" type="button" onClick={() => setNotice(null)}>
            Kapat
          </button>
        </div>
      )}

      <nav className="sistem-tabs" aria-label="Sistem yönetimi sekmeleri">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={cls('sistem-tab', activeTab === tab.key && 'is-active')}
            onClick={() => switchTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {loading ? (
        <PageLoadingCard label="Sistem verileri yükleniyor…" />
      ) : (
        <>
          {activeTab === 'overview' && dashboard && (
            <section className="sistem-stack">
              {/* Tier 1: Primary Service & Runtime Status */}
              <div className="sistem-grid sistem-grid--six">
                <Metric label="Sunucu" value={STATUS_LABELS[dashboard.server.status] || dashboard.server.status} tone={statusTone(dashboard.server.status)} />
                <Metric label="Uygulama" value={STATUS_LABELS[dashboard.application.status] || dashboard.application.status} detail={dashboard.application.message} tone={statusTone(dashboard.application.status)} />
                <Metric label="PostgreSQL" value={STATUS_LABELS[String(dashboard.postgres.status)] || String(dashboard.postgres.status)} detail={`${dashboard.postgres.connections || 0} bağlantı`} tone={statusTone(String(dashboard.postgres.status))} />
                <Metric label="Nginx" value={STATUS_LABELS[String(dashboard.nginx?.status || 'unknown')] || '-'} tone={statusTone(String(dashboard.nginx?.status))} />
                <Metric label="Gunicorn" value={STATUS_LABELS[String(dashboard.gunicorn?.status || 'unknown')] || '-'} tone={statusTone(String(dashboard.gunicorn?.status))} />
                <Metric label="Aktif oturum" value={String(dashboard.active_users)} detail={`${dashboard.running_jobs} çalışan görev`} />
                <Metric
                  label="Bakım modu"
                  value={dashboard.maintenance_mode?.enabled ? 'Açık' : 'Kapalı'}
                  tone={dashboard.maintenance_mode?.enabled ? 'danger' : 'muted'}
                />
              </div>

              {/* Tier 2: Live Resource Meters */}
              <div className="sistem-grid sistem-grid--four">
                <ResourceMeter label="CPU" percent={Number(dashboard.cpu_percent || 0)} />
                <ResourceMeter label="RAM" percent={Number(dashboard.ram_percent || 0)} warnAt={90} dangerAt={95} />
                <ResourceMeter label="Takas (Swap)" percent={Number(dashboard.swap_percent || 0)} warnAt={50} dangerAt={80} />
                <ResourceMeter label="Disk" percent={Number(dashboard.disk_percent || 0)} warnAt={85} dangerAt={90} />
              </div>

              {/* Tier 3: Wide Summary Cards (Last Backup & Last Open Error) */}
              <div className="sistem-grid sistem-grid--two">
                <article className="sistem-summary-card">
                  <div className="sistem-summary-head">
                    <span className="sistem-summary-label">Son Yedek</span>
                    {dashboard.last_backup?.last_run_status ? (
                      <Badge status={dashboard.last_backup.last_run_status} />
                    ) : null}
                  </div>
                  <div className="sistem-summary-value" title={dashboard.last_backup?.filename || ''}>
                    {dashboard.last_backup?.filename || 'Henüz yedek yok'}
                  </div>
                  <p className="sistem-summary-detail">
                    {[
                      formatDate(dashboard.last_backup?.last_run_at || dashboard.last_backup?.started_at),
                      dashboard.last_backup?.size_bytes ? formatBytes(dashboard.last_backup.size_bytes) : null,
                    ].filter(Boolean).join(' · ') || 'Zamanlanmış yedek bilgisi bulunamadı.'}
                  </p>
                </article>

                <article className={cls('sistem-summary-card', Boolean(dashboard.last_error) && 'is-danger')}>
                  <div className="sistem-summary-head">
                    <span className="sistem-summary-label">Son Açık Hata</span>
                    {dashboard.last_error ? (
                      <button
                        type="button"
                        className="sistem-btn"
                        style={{ minHeight: 28, padding: '3px 10px', fontSize: 11.5 }}
                        onClick={() => switchTab('errors')}
                      >
                        Hata Merkezine Git
                      </button>
                    ) : (
                      <Badge status="up" />
                    )}
                  </div>
                  <div className="sistem-summary-value" title={dashboard.last_error?.error_type || ''}>
                    {dashboard.last_error?.error_type || 'Açık hata yok'}
                  </div>
                  <p className="sistem-summary-detail" title={dashboard.last_error?.message || ''}>
                    {dashboard.last_error
                      ? `${dashboard.last_error.message} (${dashboard.last_error.occurrence_count}× · ${formatDate(dashboard.last_error.last_seen_at)})`
                      : 'Tüm sistem hataları temiz görünüyor.'}
                  </p>
                </article>
              </div>

              {/* Tier 4: Full Health Summary */}
              <Panel title="Sağlık Özeti" description={`Son yenileme: ${formatDate(dashboard.collected_at)}`}>
                <div className="sistem-table-wrap sistem-table-wrap--overview">
                  <table className="sistem-table sistem-rtable">
                    <thead><tr><th style={{ width: '22%' }}>Servis</th><th style={{ width: '16%' }}>Durum</th><th>Mesaj</th></tr></thead>
                    <tbody>
                      {(dashboard.health_preview || []).map((h) => (
                        <tr key={h.code}>
                          <td className="is-primary" data-label="Servis"><strong>{h.label}</strong></td>
                          <td data-label="Durum"><Badge status={h.status} /></td>
                          <td className="is-block" data-label="Mesaj">{h.message || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </section>
          )}

          {activeTab === 'health' && (
            <Panel title="Sistem sağlığı" description="Son kontrol zamanı satırda">
              <div className="sistem-table-wrap sistem-table-wrap--health">
                <table className="sistem-table sistem-rtable">
                  <thead><tr><th>Bileşen</th><th>Durum</th><th>Mesaj</th><th>Kontrol</th></tr></thead>
                  <tbody>
                    {health.map((h) => (
                      <tr key={h.code}>
                        <td className="is-primary" data-label="Bileşen"><strong>{h.label}</strong><div><small>{h.category}</small></div></td>
                        <td className="sistem-nowrap" data-label="Durum"><Badge status={h.status} /></td>
                        <td className="is-block" data-label="Mesaj">{h.message || '-'}</td>
                        <td className="sistem-nowrap" data-label="Kontrol">{formatDate(h.checked_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {activeTab === 'services' && (
            <Panel title="Servisler" description={opsEnabled ? 'Kritik işlemler yazılı onay ister' : 'Ops bu ortamda kapalı (Docker/dev)'}>
              <div className="sistem-table-wrap sistem-table-wrap--services">
                <table className="sistem-table sistem-rtable">
                  <thead>
                    <tr>
                      <th>Ad</th><th>Durum</th><th>Uptime</th><th>Bellek</th><th>PID</th><th>Son restart</th><th>İşlem</th>
                    </tr>
                  </thead>
                  <tbody>
                    {services.map((s) => (
                      <tr key={s.code}>
                        <td className="is-primary sistem-nowrap" data-label="Ad"><strong>{s.label}</strong><div><small>{s.unit}</small></div></td>
                        <td className="sistem-nowrap" data-label="Durum"><Badge status={s.status} /></td>
                        <td className="sistem-nowrap" data-label="Uptime">{formatUptime(s.uptime_sec)}</td>
                        <td className="sistem-nowrap" data-label="Bellek">{s.memory_bytes ? formatBytes(s.memory_bytes) : '-'}</td>
                        <td className="sistem-nowrap" data-label="PID">{s.pid || '-'}</td>
                        <td className="sistem-nowrap" data-label="Son restart">{s.active_enter_timestamp || '-'}</td>
                        <td className="is-actions" data-label="İşlem">
                          <div className="sistem-toolbar" style={{ marginBottom: 0 }}>
                            <button type="button" className="sistem-btn" disabled={!opsEnabled || busy !== null} onClick={() => handleServiceAction(s.code, s.label, 'restart')}>Yeniden Başlat</button>
                            <button type="button" className="sistem-btn sistem-btn--danger" disabled={!opsEnabled || busy !== null} onClick={() => handleServiceAction(s.code, s.label, 'stop')}>Durdur</button>
                            <button type="button" className="sistem-btn sistem-btn--primary" disabled={!opsEnabled || busy !== null} onClick={() => handleServiceAction(s.code, s.label, 'start')}>Başlat</button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}

          {activeTab === 'logs' && (
            <Panel title="Log Merkezi" description="Dosyalar belleğe tam yüklenmez; kuyruk okuma">
              <div className="sistem-toolbar">
                <PortalSelect
                  ariaLabel="Log kaynağı"
                  size="sm"
                  value={logSource}
                  onChange={setLogSource}
                  options={logSourceOptions.length ? logSourceOptions : [{ value: logSource, label: logSource }]}
                />
                <div className="sistem-search-wrap">
                  <Search size={15} aria-hidden="true" />
                  <input
                    className="sistem-input"
                    aria-label="Log içinde ara"
                    value={logQuery}
                    onChange={(e) => setLogQuery(e.target.value)}
                    placeholder="Log içinde ara…"
                  />
                </div>
                <PortalSelect
                  ariaLabel="Log seviyesi"
                  size="sm"
                  value={logLevels}
                  onChange={setLogLevels}
                  options={LOG_LEVEL_OPTIONS}
                />
                <button className="sistem-btn" type="button" onClick={() => void loadLogs()}>
                  <RefreshCw size={14} />
                  <span>Yenile</span>
                </button>
                <button
                  className={cls('sistem-btn', liveLogs && 'sistem-btn--primary')}
                  type="button"
                  onClick={() => setLiveLogs((v) => !v)}
                >
                  {liveLogs ? 'Canlı: Açık' : 'Canlı izle'}
                </button>
                <button
                  className="sistem-btn"
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(logLines.map((l) => l.text).join('\n'));
                    setNotice({ type: 'info', text: 'Log panoya kopyalandı.' });
                  }}
                >
                  <Copy size={14} />
                  <span>Kopyala</span>
                </button>
                <a className="sistem-btn" href={`/api/sistem-yonetimi/api/logs/download/?source=${encodeURIComponent(logSource)}`}>
                  <Download size={14} />
                  <span>İndir</span>
                </a>
              </div>
              <div className="sistem-log">
                {logLines.length === 0 ? <div>Kayıt yok</div> : logLines.map((line, idx) => (
                  <div key={`${line.offset}-${idx}`} className="sistem-log-entry">
                    <div
                      className={cls(
                        'sistem-log-line',
                        (line.level === 'ERROR' || line.level === 'CRITICAL') && 'is-error',
                        line.level === 'WARNING' && 'is-warn',
                        line.level === 'DEBUG' && 'is-debug',
                      )}
                    >
                      {line.text}
                    </div>
                    {line.explanation && (
                      <div className="sistem-log-explain">
                        <strong>{line.explanation.title}</strong>
                        <span>{line.explanation.text}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </Panel>
          )}

          {activeTab === 'errors' && (
            <div className="sistem-grid sistem-grid--two">
              <Panel title="Hata Merkezi" description={`${errorTotal} kayıt`}>
                <div className="sistem-toolbar">
                  <div className="sistem-search-wrap">
                    <Search size={15} aria-hidden="true" />
                    <input
                      className="sistem-input"
                      aria-label="Hata ara"
                      value={errorQuery}
                      onChange={(e) => {
                        setErrorQuery(e.target.value);
                        setErrorPage(1);
                      }}
                      placeholder="Mesaj, tür veya modül ara…"
                    />
                  </div>
                  <PortalSelect
                    ariaLabel="Hata durumu"
                    size="sm"
                    value={errorStatus}
                    onChange={(val) => {
                      setErrorStatus(val);
                      setErrorPage(1);
                    }}
                    options={ERROR_STATUS_OPTIONS}
                  />
                  <button className="sistem-btn" type="button" onClick={() => void loadErrors()}>
                    <RefreshCw size={14} />
                    <span>Yenile</span>
                  </button>
                </div>
                {errors.length === 0 ? (
                  <div className="sistem-empty">Bu filtrede hata kaydı bulunamadı.</div>
                ) : (
                  <div className="sistem-table-wrap sistem-table-wrap--errors">
                    <table className="sistem-table sistem-rtable">
                      <thead>
                        <tr><th>Tarih</th><th>Modül</th><th>Tür</th><th>Mesaj</th><th>Tekrar</th><th>Durum</th></tr>
                      </thead>
                      <tbody>
                        {errors.map((e) => (
                          <tr
                            key={e.id}
                            className={selectedError?.id === e.id ? 'is-selected' : undefined}
                            style={{ cursor: 'pointer' }}
                            onClick={async () => {
                              const res = await fetchErrorDetail(e.id);
                              if (res.success && res.data) setSelectedError(res.data);
                              else setNotice({ type: 'error', text: res.error || 'Hata detayı alınamadı.' });
                            }}
                          >
                            <td className="sistem-nowrap" data-label="Tarih">{formatDate(e.last_seen_at)}</td>
                            <td className="sistem-nowrap" data-label="Modül">{e.module || '-'}</td>
                            <td className="is-primary sistem-nowrap" data-label="Tür">{e.error_type}</td>
                            <td className="is-block sistem-cell-desc" data-label="Mesaj">{e.message.slice(0, 120)}</td>
                            <td className="sistem-nowrap" data-label="Tekrar">{e.occurrence_count}</td>
                            <td className="sistem-nowrap" data-label="Durum"><Badge status={e.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <PaginationBar
                  page={errorPage}
                  pageSize={PAGE_SIZE_LIST}
                  total={errorTotal}
                  onChange={setErrorPage}
                />
              </Panel>
              <Panel title="Detay" description="Stack trace ve istek bilgisi">
                {!selectedError ? <div className="sistem-empty">Bir hata seçin</div> : (
                  <div className="sistem-stack">
                    <Badge status={selectedError.status} />
                    <div className="sistem-kv"><span>Tür</span><strong>{selectedError.error_type}</strong></div>
                    <div className="sistem-kv"><span>URL</span><strong>{selectedError.request_url || '-'}</strong></div>
                    <div className="sistem-kv"><span>Method</span><strong>{selectedError.http_method || '-'}</strong></div>
                    <div className="sistem-kv"><span>IP</span><strong>{selectedError.ip_address || '-'}</strong></div>
                    <div className="sistem-kv"><span>Kullanıcı</span><strong>{selectedError.user_id || '-'}</strong></div>
                    <pre className="sistem-log" style={{ maxHeight: 280 }}>{selectedError.stack_trace || selectedError.message}</pre>
                    <div className="sistem-toolbar" style={{ marginBottom: 0 }}>
                      <button
                        className="sistem-btn sistem-btn--primary"
                        type="button"
                        disabled={busy === `err-${selectedError.id}`}
                        onClick={async () => {
                          setBusy(`err-${selectedError.id}`);
                          const res = await patchError(selectedError.id, { status: 'resolved' });
                          setBusy(null);
                          if (res.success) {
                            setSelectedError({ ...selectedError, status: 'resolved' });
                            setNotice({ type: 'success', text: 'Hata çözüldü olarak işaretlendi.' });
                            void loadErrors();
                          } else {
                            setNotice({ type: 'error', text: res.error || 'Hata durumu güncellenemedi.' });
                          }
                        }}
                      >
                        Çözüldü
                      </button>
                      <button
                        className="sistem-btn"
                        type="button"
                        disabled={busy === `err-${selectedError.id}`}
                        onClick={async () => {
                          setBusy(`err-${selectedError.id}`);
                          const res = await patchError(selectedError.id, { status: 'ignored' });
                          setBusy(null);
                          if (res.success) {
                            setSelectedError({ ...selectedError, status: 'ignored' });
                            setNotice({ type: 'success', text: 'Hata yok sayıldı olarak işaretlendi.' });
                            void loadErrors();
                          } else {
                            setNotice({ type: 'error', text: res.error || 'Hata durumu güncellenemedi.' });
                          }
                        }}
                      >
                        Yok say
                      </button>
                    </div>
                  </div>
                )}
              </Panel>
            </div>
          )}

          {activeTab === 'jobs' && (
            <div className="sistem-stack">
              <Panel title="Arka plan görevleri" description="Cron + manuel çalıştırma">
                <div className="sistem-table-wrap sistem-table-wrap--jobs">
                  <table className="sistem-table sistem-rtable">
                    <thead><tr><th>Görev</th><th>Cron</th><th>Son çalışma</th><th>Sonuç</th><th style={{ textAlign: 'right' }}>İşlem</th></tr></thead>
                    <tbody>
                      {jobs.map((j) => (
                        <tr key={j.code}>
                          <td className="is-primary sistem-cell-desc" data-label="Görev"><strong>{j.label}</strong><div><small>{j.command}</small></div></td>
                          <td className="sistem-nowrap" data-label="Cron"><code>{j.cron_hint || '-'}</code></td>
                          <td className="sistem-nowrap" data-label="Son çalışma">{formatDate(j.last_run?.finished_at || j.last_run?.started_at)}</td>
                          <td className="sistem-nowrap" data-label="Sonuç">{j.last_run ? <Badge status={j.last_run.status} /> : '-'}</td>
                          <td className="is-actions sistem-nowrap" data-label="İşlem" style={{ textAlign: 'right' }}>
                            <button
                              type="button"
                              className="sistem-btn sistem-btn--primary"
                              disabled={busy !== null}
                              onClick={() => handleRunJob(j)}
                            >
                              <Play size={13} />
                              <span>Çalıştır</span>
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
              <Panel title="Aktif / son iş" description="Çıktı">
                {!activeRun ? <div className="sistem-empty">Henüz manuel çalıştırma yok</div> : (
                  <div className="sistem-stack">
                    <Badge status={activeRun.status} />
                    <div className="sistem-kv"><span>Süre</span><strong>{activeRun.duration_ms != null ? `${activeRun.duration_ms} ms` : '-'}</strong></div>
                    <div>{activeRun.result_message}</div>
                    <pre className="sistem-log">{activeRun.output || '—'}</pre>
                  </div>
                )}
              </Panel>
            </div>
          )}

          {activeTab === 'audit' && (
            <Panel title="Audit Log" description={`${auditTotal} kayıt`}>
              <div className="sistem-toolbar">
                <div className="sistem-search-wrap">
                  <Search size={15} aria-hidden="true" />
                  <input
                    className="sistem-input"
                    aria-label="Audit log ara"
                    value={auditQuery}
                    onChange={(e) => {
                      setAuditQuery(e.target.value);
                      setAuditPage(1);
                    }}
                    placeholder="Açıklama, işlem veya modül ara…"
                  />
                </div>
                <PortalSelect
                  ariaLabel="Modül filtresi"
                  size="sm"
                  value={auditModule}
                  onChange={(val) => {
                    setAuditModule(val);
                    setAuditPage(1);
                  }}
                  options={auditModuleOptions}
                />
                <button className="sistem-btn" type="button" onClick={() => void loadAudit()}>
                  <RefreshCw size={14} />
                  <span>Yenile</span>
                </button>
              </div>
              {audit.length === 0 ? (
                <div className="sistem-empty">Bu filtrede denetim kaydı bulunamadı.</div>
              ) : (
                <div className="sistem-table-wrap sistem-table-wrap--audit">
                  <table className="sistem-table sistem-rtable">
                    <thead><tr><th>Tarih</th><th>Kullanıcı</th><th>Modül</th><th>İşlem</th><th>Açıklama</th><th>IP</th></tr></thead>
                    <tbody>
                      {audit.map((a) => (
                        <tr key={a.id}>
                          <td className="sistem-nowrap" data-label="Tarih">{formatDate(a.created_at)}</td>
                          <td className="sistem-nowrap" data-label="Kullanıcı">{a.user_id || '-'}</td>
                          <td className="sistem-nowrap" data-label="Modül">{a.module}</td>
                          <td className="sistem-nowrap" data-label="İşlem">{a.action}</td>
                          <td className="is-block sistem-cell-desc" data-label="Açıklama">{a.description}</td>
                          <td className="sistem-nowrap" data-label="IP">{a.ip_address || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <PaginationBar
                page={auditPage}
                pageSize={PAGE_SIZE_LIST}
                total={auditTotal}
                onChange={setAuditPage}
              />
            </Panel>
          )}

          {activeTab === 'performance' && (
            <Panel title="Performans" description="Canlı + geçmiş örnekler">
              <div className="sistem-toolbar">
                {['1h', '24h', '7d', '30d'].map((r) => (
                  <button
                    key={r}
                    className={cls('sistem-btn', perfRange === r && 'sistem-btn--primary')}
                    type="button"
                    onClick={() => setPerfRange(r)}
                  >
                    {r}
                  </button>
                ))}
                <button className="sistem-btn" type="button" onClick={() => void loadTabData('performance')}>
                  <RefreshCw size={14} />
                  <span>Yenile</span>
                </button>
              </div>
              <div className="sistem-chart">
                <Spark title="CPU %" values={spark.cpu} />
                <Spark title="RAM %" values={spark.ram} />
                <Spark title="Disk %" values={spark.disk} />
                <Spark title="PG bağlantı" values={spark.pg} />
              </div>
              {perf?.live && (
                <div className="sistem-grid sistem-grid--metrics" style={{ marginTop: 16 }}>
                  <Metric label="Canlı CPU" value={`${Number(perf.live.cpu_percent || 0).toFixed(1)}%`} />
                  <Metric label="Canlı RAM" value={`${Number(perf.live.ram_percent || 0).toFixed(1)}%`} />
                  <Metric label="Canlı takas" value={`${Number(perf.live.swap_percent || 0).toFixed(1)}%`} />
                  <Metric label="Canlı Disk" value={`${Number(perf.live.disk_percent || 0).toFixed(1)}%`} />
                </div>
              )}
            </Panel>
          )}

          {activeTab === 'storage' && storage && (
            <div className="sistem-grid sistem-grid--two">
              <Panel title="Disk" description="Kök dosya sistemi">
                <div className="sistem-stack">
                  <div className="sistem-kv"><span>Toplam</span><strong>{formatBytes(Number(storage.disk.total_bytes || 0))}</strong></div>
                  <div className="sistem-kv"><span>Kullanılan</span><strong>{formatBytes(Number(storage.disk.used_bytes || 0))}</strong></div>
                  <div className="sistem-kv"><span>Boş</span><strong>{formatBytes(Number(storage.disk.free_bytes || 0))}</strong></div>
                  <div className="sistem-progress"><span style={{ width: `${Math.min(100, Number(storage.disk.percent || 0))}%` }} /></div>
                </div>
              </Panel>
              <Panel title="Klasörler" description="Uygulama dizinleri">
                <div className="sistem-table-wrap sistem-table-wrap--storage">
                  <table className="sistem-table sistem-rtable">
                    <thead><tr><th>Anahtar</th><th>Yol</th><th>Boyut</th><th>Dosya</th></tr></thead>
                    <tbody>
                      {storage.folders.map((f) => (
                        <tr key={f.key}>
                          <td className="is-primary" data-label="Anahtar"><strong>{f.key}</strong></td>
                          <td className="is-block" data-label="Yol"><small>{f.path}</small></td>
                          <td className="sistem-nowrap" data-label="Boyut">{formatBytes(f.size_bytes)}</td>
                          <td className="sistem-nowrap" data-label="Dosya">{f.file_count}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
              <Panel title="En büyük klasörler" description="Örnekleme limitli">
                <div className="sistem-table-wrap sistem-table-wrap--storage">
                  <table className="sistem-table sistem-rtable">
                    <thead><tr><th>Ad</th><th>Boyut</th></tr></thead>
                    <tbody>
                      {(storage.largest || []).map((f) => (
                        <tr key={f.path}>
                          <td className="is-primary" data-label="Ad"><strong>{f.name}</strong><div><small>{f.path}</small></div></td>
                          <td className="sistem-nowrap" data-label="Boyut">{formatBytes(f.size_bytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            </div>
          )}

          {activeTab === 'timeline' && (
            <Panel title="Günlükler" description={`${timelineTotal} olay`}>
              <div className="sistem-toolbar">
                <div className="sistem-search-wrap">
                  <Search size={15} aria-hidden="true" />
                  <input
                    className="sistem-input"
                    aria-label="Günlüklerde ara"
                    value={timelineQuery}
                    onChange={(e) => {
                      setTimelineQuery(e.target.value);
                      setTimelinePage(1);
                    }}
                    placeholder="Başlık veya detay ara…"
                  />
                </div>
                <PortalSelect
                  ariaLabel="Olay kategorisi"
                  size="sm"
                  value={timelineCategory}
                  onChange={(val) => {
                    setTimelineCategory(val);
                    setTimelinePage(1);
                  }}
                  options={TIMELINE_CATEGORY_OPTIONS}
                />
                <button className="sistem-btn" type="button" onClick={() => void loadTimeline()}>
                  <RefreshCw size={14} />
                  <span>Yenile</span>
                </button>
              </div>
              <div className="sistem-timeline">
                {timeline.length === 0 ? (
                  <div className="sistem-empty">Bu filtrede olay bulunamadı.</div>
                ) : (
                  timeline.map((t) => (
                    <div key={t.id} className="sistem-timeline-item">
                      <time>{formatDate(t.created_at)}</time>
                      <div>
                        <Badge status={t.level === 'error' ? 'down' : t.level === 'success' ? 'up' : t.level === 'warning' ? 'warn' : 'unknown'} />
                        {' '}<strong>{t.title}</strong>
                        {t.detail && <div><small>{t.detail}</small></div>}
                      </div>
                    </div>
                  ))
                )}
              </div>
              <PaginationBar
                page={timelinePage}
                pageSize={PAGE_SIZE_TIMELINE}
                total={timelineTotal}
                onChange={setTimelinePage}
              />
            </Panel>
          )}

          {activeTab === 'settings' && settings && (
            <div className="sistem-stack">
              <Panel title="Bakım modu" description="Deploy veya güncelleme sırasında ziyaretçilere bilgilendirme sayfası gösterir">
                {maintenance ? (
                  <div className="sistem-stack">
                    <div className="sistem-kv">
                      <span>Durum</span>
                      <strong>{maintenance.enabled ? 'Açık' : 'Kapalı'}</strong>
                    </div>
                    <div className="sistem-kv">
                      <span>Flag dosyası</span>
                      <strong>{maintenance.flag_path}</strong>
                    </div>
                    <div className="sistem-kv">
                      <span>Nginx snippet</span>
                      <strong>{maintenance.nginx_snippet_installed ? 'Kurulu' : 'Kurulu değil'}</strong>
                    </div>
                    {maintenance.env_override && (
                      <div className="sistem-notice sistem-notice--error">
                        LMS_MAINTENANCE ortam değişkeni aktif — panelden kontrol devre dışı. /etc/lms/env dosyasını kontrol edin.
                      </div>
                    )}
                    {!maintenance.nginx_snippet_installed && (
                      <div className="sistem-notice sistem-notice--info">
                        Nginx bakım snippet kurulu değil. Sunucuda bir kez:{' '}
                        <code>sudo ./backend/scripts/install-maintenance-nginx.sh</code>
                      </div>
                    )}
                    {!maintenance.can_control && !maintenance.env_override && (
                      <div className="sistem-notice sistem-notice--error">
                        Flag dosyası yazılamıyor. Sunucuda root ile bir kez çalıştırın:{' '}
                        <code>
                          sudo LMS_BACKEND_SERVICE=lms-backend ./backend/scripts/install-maintenance-state-dir.sh
                        </code>
                      </div>
                    )}
                    <div className="sistem-toolbar" style={{ marginBottom: 0 }}>
                      <button
                        className="sistem-btn sistem-btn--danger"
                        type="button"
                        disabled={busy === 'maintenance' || !maintenance.can_control || maintenance.enabled}
                        onClick={() => handleMaintenanceToggle(true)}
                      >
                        Bakım modunu aç
                      </button>
                      <button
                        className="sistem-btn sistem-btn--primary"
                        type="button"
                        disabled={busy === 'maintenance' || !maintenance.can_control || !maintenance.enabled}
                        onClick={() => handleMaintenanceToggle(false)}
                      >
                        Bakım modunu kapat
                      </button>
                    </div>
                    <p className="sistem-hint">
                      Onay metinleri: açmak için <strong>BAKIM_AC</strong>, kapatmak için <strong>BAKIM_KAPAT</strong>
                    </p>
                  </div>
                ) : (
                  <div className="sistem-empty">Bakım durumu yüklenemedi</div>
                )}
              </Panel>

              <Panel title="Ayarlar" description="Eşikler ve ops">
                <div className="sistem-toolbar">
                  <label>Poll (sn)<input type="number" min={5} max={3600} value={settings.poll_interval_sec} onChange={(e) => setSettings({ ...settings, poll_interval_sec: Number(e.target.value) })} /></label>
                  <label>Disk uyarı %<input type="number" min={1} max={99} value={settings.disk_warn_percent} onChange={(e) => setSettings({ ...settings, disk_warn_percent: Number(e.target.value) })} /></label>
                  <label>Disk kritik %<input type="number" min={2} max={100} value={settings.disk_critical_percent} onChange={(e) => setSettings({ ...settings, disk_critical_percent: Number(e.target.value) })} /></label>
                  <label>Hata/dk<input type="number" min={1} max={10000} value={settings.error_rate_warn_per_min} onChange={(e) => setSettings({ ...settings, error_rate_warn_per_min: Number(e.target.value) })} /></label>
                  <label>
                    <input type="checkbox" checked={settings.ops_enabled} onChange={(e) => setSettings({ ...settings, ops_enabled: e.target.checked })} />
                    Ops açık
                  </label>
                  <button className="sistem-btn sistem-btn--primary" type="button" disabled={busy === 'settings'} onClick={handleSaveSettings}>
                    Kaydet
                  </button>
                </div>
                <div className="sistem-stack">
                  <div className="sistem-kv"><span>Docker modu</span><strong>{settings.docker_mode ? 'Evet' : 'Hayır'}</strong></div>
                  <div className="sistem-kv"><span>Helper</span><strong>{settings.helper_path}</strong></div>
                  {Object.entries(settings.paths || {}).map(([k, v]) => (
                    <div className="sistem-kv" key={k}><span>{k}</span><strong>{v}</strong></div>
                  ))}
                </div>
              </Panel>
            </div>
          )}
        </>
      )}

      <AuraActionModal
        state={confirmState}
        onClose={() => setConfirmState(null)}
      />
    </div>
  );
}

function AuraActionModal({
  state,
  onClose,
}: {
  state: ConfirmModalState | null;
  onClose: () => void;
}) {
  const [mounted, setMounted] = useState(false);
  const [typed, setTyped] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setTyped('');
    setSubmitting(false);
  }, [state]);

  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [state, submitting, onClose]);

  if (!state || !mounted) return null;

  const matches = !state.requireText || typed.trim() === state.requireText;

  const handleConfirm = async () => {
    if (!matches || submitting) return;
    setSubmitting(true);
    try {
      await state.onConfirm();
    } finally {
      setSubmitting(false);
      onClose();
    }
  };

  return createPortal(
    <div
      className="sistem-modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        className="sistem-modal-card"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sistem-modal-head">
          <div
            className={cls(
              'sistem-modal-icon',
              state.variant === 'danger' && 'is-danger',
              state.variant === 'warning' && 'is-warning',
            )}
            aria-hidden="true"
          >
            {state.variant === 'danger' ? <ShieldAlert size={20} /> : <AlertTriangle size={20} />}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 className="sistem-modal-title">{state.title}</h3>
            <p className="sistem-modal-desc">{state.description}</p>
          </div>
          <button
            type="button"
            className="sistem-modal-close"
            onClick={onClose}
            disabled={submitting}
            aria-label="Kapat"
          >
            <X size={16} />
          </button>
        </div>

        {state.requireText ? (
          <div className="sistem-stack">
            <label style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--sy-text-2)' }}>
              Onay metni: <code>{state.requireText}</code>
            </label>
            <input
              type="text"
              className="sistem-input"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={state.requireText}
              autoFocus
              disabled={submitting}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matches) void handleConfirm();
              }}
            />
          </div>
        ) : null}

        <div className="sistem-modal-actions">
          <button type="button" className="sistem-btn" onClick={onClose} disabled={submitting}>
            Vazgeç
          </button>
          <button
            type="button"
            className={cls(
              'sistem-btn',
              state.variant === 'danger' ? 'sistem-btn--danger' : 'sistem-btn--primary',
            )}
            onClick={() => void handleConfirm()}
            disabled={!matches || submitting}
          >
            {submitting ? 'İşleniyor…' : state.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function PaginationBar({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onChange: (next: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize && page === 1) return null;
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);

  return (
    <div className="sistem-pager">
      <span>
        {start}–{end} / {total} kayıt (Sayfa {page}/{totalPages})
      </span>
      <div className="sistem-pager-actions">
        <button
          type="button"
          className="sistem-btn"
          disabled={page <= 1}
          onClick={() => onChange(Math.max(1, page - 1))}
        >
          <ChevronLeft size={14} />
          <span>Önceki</span>
        </button>
        <button
          type="button"
          className="sistem-btn"
          disabled={page >= totalPages}
          onClick={() => onChange(Math.min(totalPages, page + 1))}
        >
          <span>Sonraki</span>
          <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
}

function ResourceMeter({
  label,
  percent,
  warnAt = 75,
  dangerAt = 90,
}: {
  label: string;
  percent: number;
  warnAt?: number;
  dangerAt?: number;
}) {
  const safe = Math.max(0, Math.min(100, Number.isFinite(percent) ? percent : 0));
  const tone = safe >= dangerAt ? 'danger' : safe >= warnAt ? 'warning' : 'default';
  return (
    <article className={cls('sistem-metric', tone !== 'default' && `sistem-metric--${tone}`)}>
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <span>{label}</span>
        <strong>{safe.toFixed(1)}%</strong>
      </div>
      <div className="sistem-meter-track" aria-hidden="true">
        <div
          className={cls(
            'sistem-meter-fill',
            safe >= dangerAt ? 'is-danger' : safe >= warnAt ? 'is-warn' : '',
          )}
          style={{ width: `${safe}%` }}
        />
      </div>
    </article>
  );
}

function Metric({ label, value, detail, tone = 'default' }: { label: string; value: string; detail?: string; tone?: string }) {
  return (
    <article className={cls('sistem-metric', tone !== 'default' && `sistem-metric--${tone}`)}>
      <span>{label}</span>
      <strong>{value}</strong>
      {detail && <small>{detail}</small>}
    </article>
  );
}

function Panel({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section className="sistem-card">
      <div className="sistem-card-header">
        <div>
          <h3>{title}</h3>
          {description && <p>{description}</p>}
        </div>
      </div>
      <div className="sistem-card-body">{children}</div>
    </section>
  );
}

function Badge({ status }: { status: string }) {
  return <span className={cls('sistem-badge', `sistem-badge--${statusTone(status)}`)}>{STATUS_LABELS[status] || status}</span>;
}

function Spark({ title, values }: { title: string; values: number[] }) {
  const max = Math.max(1, ...values);
  return (
    <div className="sistem-chart-box">
      <strong>{title}</strong>
      <div className="sistem-spark">
        {values.length === 0 ? <small>Veri yok — cron ile collect_system_metrics çalıştırın</small> : values.map((v, i) => (
          <i key={i} style={{ height: `${Math.max(4, (v / max) * 100)}%` }} title={String(v)} />
        ))}
      </div>
    </div>
  );
}
