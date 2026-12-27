'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Database, Download, RefreshCw, Search } from 'lucide-react';
import PortalSelect from '@/components/ui/PortalSelect';
import {
  analyzeBackup,
  cancelJob,
  cleanupStaleJobs,
  createBackup,
  createResource,
  deactivateResource,
  deleteBackup,
  downloadBackup,
  dryRunBackup,
  fetchBackups,
  fetchDashboard,
  fetchJob,
  fetchLogs,
  fetchResources,
  fetchSchedule,
  fetchSettings,
  formatBytes,
  logsExportUrl,
  patchResource,
  previewBackup,
  purgeBackups,
  restoreBackup,
  runScheduleNow,
  sendTestNotificationEmail,
  syncResources,
  updateSchedule,
  updateSettings,
  uploadBackup,
  verifyBackup,
  type BackupArtifact,
  type BackupJob,
  type BackupResource,
  type BackupSettingsData,
  type BackupStartResponse,
  type DashboardData,
  type OperationLog,
  type ScheduleData,
} from '@/lib/yedekleme-api';
import {
  ACTION_LABELS,
  ConfirmDialog,
  EmptyState,
  FREQUENCY_LABELS,
  JobProgress,
  JsonPreview,
  KeyValue,
  KIND_LABELS,
  MetricCard,
  PaginationBar,
  Panel,
  ProgressBar,
  STATUS_LABELS,
  StatusBadge,
  TableEmpty,
  cls,
  formatDate,
  type ConfirmOptions,
} from './YedeklemePrimitives';
import './yedekleme.css';

type TabKey =
  | 'dashboard'
  | 'manual'
  | 'schedule'
  | 'resources'
  | 'history'
  | 'restore'
  | 'logs'
  | 'settings';

type Notice = { type: 'success' | 'error' | 'info'; text: string } | null;
type ConfirmState = (ConfirmOptions & { resolve: (ok: boolean) => void }) | null;
type ResourceTypes = Array<{ value: string; label: string }>;

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'dashboard', label: 'Genel Durum' },
  { key: 'manual', label: 'Manuel Yedek' },
  { key: 'schedule', label: 'Otomatik Yedekleme' },
  { key: 'resources', label: 'Kaynaklar' },
  { key: 'history', label: 'Yedek Geçmişi' },
  { key: 'restore', label: 'Geri Yükleme' },
  { key: 'logs', label: 'Günlükler' },
  { key: 'settings', label: 'Ayarlar' },
];

const LOG_PAGE_SIZE = 25;
const HISTORY_PAGE_SIZE = 12;

const emptyManual = {
  kind: 'full',
  encrypt: false,
  compress: true,
  resource_codes: [] as string[],
};

const emptyManualResource = {
  code: '',
  name: '',
  resource_type: 'other',
  description: '',
  handler_key: 'other',
  priority: 100,
  is_active: true,
  is_default: false,
  encrypt: false,
  compress: true,
  is_restorable: true,
};

function dayPartLabel(hour: number): string {
  if (hour >= 0 && hour < 6) return 'gece';
  if (hour < 12) return 'sabah';
  if (hour < 18) return 'öğleden sonra';
  return 'akşam';
}

function formatScheduleClock(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function formatScheduleTime(hour: number, minute: number): string {
  return `${formatScheduleClock(hour, minute)} (${dayPartLabel(hour)})`;
}

function parseTimeInputValue(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function errorText(fallback: string, error?: string) {
  if (!error?.trim()) return fallback;
  if (error.includes(fallback.replace(/\.$/, ''))) return error;
  return `${fallback} ${error}`;
}

function formatAge(seconds: number | null | undefined): string {
  if (seconds == null) return 'hiç sinyal yok';
  if (seconds < 90) return 'az önce';
  if (seconds < 3600) return `${Math.round(seconds / 60)} dk önce`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} saat önce`;
  return `${Math.round(seconds / 86400)} gün önce`;
}

function getRecordValue(data: unknown, key: string): unknown {
  return data && typeof data === 'object' ? (data as Record<string, unknown>)[key] : undefined;
}

type SchemaCompat = {
  status?: 'match' | 'mismatch' | 'unknown';
  backup_django_version?: string | null;
  current_django_version?: string | null;
  backup_migrations?: { count?: number; hash?: string } | null;
  current_migrations?: { count?: number; hash?: string } | null;
  warnings?: string[];
};

export default function YedeklemeClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabFromUrl = searchParams.get('tab') as TabKey | null;
  const initialTab = TABS.some((t) => t.key === tabFromUrl) ? (tabFromUrl as TabKey) : 'dashboard';

  const [activeTab, setActiveTab] = useState<TabKey>(initialTab);
  const [notice, setNotice] = useState<Notice>(null);
  const [loading, setLoading] = useState(true);
  const [tabLoading, setTabLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [dashboard, setDashboard] = useState<DashboardData | null>(null);
  const [schedule, setSchedule] = useState<ScheduleData | null>(null);
  const [settings, setSettings] = useState<BackupSettingsData | null>(null);
  const [resources, setResources] = useState<BackupResource[]>([]);
  const [resourceTypes, setResourceTypes] = useState<ResourceTypes>([]);
  const [artifacts, setArtifacts] = useState<BackupArtifact[]>([]);
  const [artifactCount, setArtifactCount] = useState(0);
  const [restoreCandidates, setRestoreCandidates] = useState<BackupArtifact[]>([]);
  const [logs, setLogs] = useState<OperationLog[]>([]);
  const [logsCount, setLogsCount] = useState(0);

  const [manualForm, setManualForm] = useState(emptyManual);
  const [manualResource, setManualResource] = useState(emptyManualResource);
  const [activeJob, setActiveJob] = useState<BackupJob | null>(null);

  const [resourceQuery, setResourceQuery] = useState('');
  const [resourceType, setResourceType] = useState('');
  const [resourceActive, setResourceActive] = useState('');

  const [historyQuery, setHistoryQuery] = useState('');
  const [historyStatus, setHistoryStatus] = useState('');
  const [historyKind, setHistoryKind] = useState('');
  const [historyPage, setHistoryPage] = useState(1);

  const [formErrors, setFormErrors] = useState<Record<string, string>>({});

  const [logsAction, setLogsAction] = useState('');
  const [logsSuccess, setLogsSuccess] = useState('');
  const [logsQuery, setLogsQuery] = useState('');
  const [logsPage, setLogsPage] = useState(1);

  const [previewArtifact, setPreviewArtifact] = useState<BackupArtifact | null>(null);
  const [previewData, setPreviewData] = useState<Record<string, unknown> | null>(null);
  const [restoreArtifactId, setRestoreArtifactId] = useState<number | ''>('');
  const [analyzeData, setAnalyzeData] = useState<Record<string, unknown> | null>(null);
  const [dryRunData, setDryRunData] = useState<Record<string, unknown> | null>(null);
  const [restoreConfirm, setRestoreConfirm] = useState('');
  const [restoreProgress, setRestoreProgress] = useState(0);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);

  const pendingBackupJobId = useRef<number | null>(null);
  const manualDefaultsApplied = useRef(false);
  const resourceReqSeq = useRef(0);
  const historyReqSeq = useRef(0);
  const logsReqSeq = useRef(0);
  const restoreCandidatesReqSeq = useRef(0);
  const loadedTabs = useRef<Set<TabKey>>(new Set());
  const tabLoadSeq = useRef(0);
  const hydratedRef = useRef(false);

  const askConfirm = useCallback(
    (options: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        setConfirmState({ ...options, resolve });
      }),
    [],
  );

  const closeConfirm = (ok: boolean) => {
    confirmState?.resolve(ok);
    setConfirmState(null);
  };

  const switchTab = useCallback(
    (tab: TabKey) => {
      setActiveTab(tab);
      setNotice(null);
      const params = new URLSearchParams(searchParams.toString());
      params.set('tab', tab);
      router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const encryptionUsable = Boolean(
    dashboard?.config.encryption_key_available && settings?.encryption_enabled !== false,
  );

  const loadDashboard = useCallback(async () => {
    const res = await fetchDashboard();
    if (res.success && res.data) {
      setDashboard(res.data);
      const running = (res.data.active_jobs || []).find((job) => job.status === 'running');
      if (running) setActiveJob((current) => current ?? running);
      return null;
    }
    return errorText('Genel durum yüklenemedi.', res.error);
  }, []);

  const loadResources = useCallback(async () => {
    const seq = ++resourceReqSeq.current;
    const params: Record<string, string | number> = { page_size: 200 };
    if (resourceQuery.trim()) params.q = resourceQuery.trim();
    if (resourceType) params.type = resourceType;
    if (resourceActive) params.active = resourceActive;
    const res = await fetchResources(params);
    if (seq !== resourceReqSeq.current) return null;
    if (res.success && res.data) {
      setResources(res.data.results);
      setResourceTypes(res.data.resource_types || []);
      return null;
    }
    return errorText('Kaynaklar yüklenemedi.', res.error);
  }, [resourceActive, resourceQuery, resourceType]);

  const loadArtifacts = useCallback(async () => {
    const seq = ++historyReqSeq.current;
    const params: Record<string, string | number> = { page: historyPage, page_size: HISTORY_PAGE_SIZE };
    if (historyQuery.trim()) params.q = historyQuery.trim();
    if (historyStatus) params.status = historyStatus;
    if (historyKind) params.kind = historyKind;
    const res = await fetchBackups(params);
    if (seq !== historyReqSeq.current) return null;
    if (res.success && res.data) {
      setArtifacts(res.data.results);
      setArtifactCount(res.data.count);
      return null;
    }
    return errorText('Yedek geçmişi yüklenemedi.', res.error);
  }, [historyKind, historyPage, historyQuery, historyStatus]);

  const loadRestoreCandidates = useCallback(async () => {
    const seq = ++restoreCandidatesReqSeq.current;
    const res = await fetchBackups({ status: 'completed', page: 1, page_size: 100 });
    if (seq !== restoreCandidatesReqSeq.current) return null;
    if (res.success && res.data) {
      setRestoreCandidates(res.data.results);
      return null;
    }
    return errorText('Geri yükleme listesi yüklenemedi.', res.error);
  }, []);

  const loadSchedule = useCallback(async () => {
    const res = await fetchSchedule();
    if (res.success && res.data) {
      setSchedule(res.data);
      return null;
    }
    return errorText('Zamanlama yüklenemedi.', res.error);
  }, []);

  const loadSettings = useCallback(async () => {
    const res = await fetchSettings();
    if (res.success && res.data) {
      const data = res.data;
      setSettings(data);
      if (!manualDefaultsApplied.current) {
        manualDefaultsApplied.current = true;
        setManualForm((form) => ({
          ...form,
          encrypt: Boolean(data.encryption_enabled && data.default_encrypt && data.encryption_key_available),
          compress: data.default_compress !== false,
        }));
      }
      return null;
    }
    return errorText('Ayarlar yüklenemedi.', res.error);
  }, []);

  const loadLogs = useCallback(async () => {
    const seq = ++logsReqSeq.current;
    const params: Record<string, string | number> = { page: logsPage, page_size: LOG_PAGE_SIZE };
    if (logsAction) params.action = logsAction;
    if (logsSuccess) params.success = logsSuccess;
    if (logsQuery.trim()) params.q = logsQuery.trim();
    const res = await fetchLogs(params);
    if (seq !== logsReqSeq.current) return null;
    if (res.success && res.data) {
      setLogs(res.data.results);
      setLogsCount(res.data.count);
      return null;
    }
    return errorText('Günlükler yüklenemedi.', res.error);
  }, [logsAction, logsPage, logsQuery, logsSuccess]);

  // Lazy per-tab loader: only fetches what the given tab needs
  const loadTab = useCallback(
    async (tab: TabKey) => {
      const loaders: Array<() => Promise<string | null>> = [];
      if (tab === 'dashboard') loaders.push(loadDashboard);
      else if (tab === 'manual') loaders.push(loadResources, loadSettings);
      else if (tab === 'schedule') loaders.push(loadSchedule, loadDashboard);
      else if (tab === 'resources') loaders.push(loadResources);
      else if (tab === 'history') loaders.push(loadArtifacts);
      else if (tab === 'restore') loaders.push(loadRestoreCandidates);
      else if (tab === 'logs') loaders.push(loadLogs);
      else if (tab === 'settings') loaders.push(loadSettings);
      const errors = (await Promise.all(loaders.map((fn) => fn()))).filter(Boolean) as string[];
      loadedTabs.current.add(tab);
      return errors;
    },
    [loadArtifacts, loadDashboard, loadLogs, loadResources, loadRestoreCandidates, loadSchedule, loadSettings],
  );

  // Initial lightweight load: dashboard + settings + active tab (not all 7 APIs at once)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setNotice(null);
      const initialLoaders: Array<Promise<string | null>> = [loadDashboard()];
      if (initialTab !== 'dashboard') {
        initialLoaders.push(...(await loadTab(initialTab).then((errs) => errs.map((e) => Promise.resolve(e)))));
      } else {
        loadedTabs.current.add('dashboard');
      }
      const errors = (await Promise.all(initialLoaders)).filter(Boolean) as string[];
      if (!cancelled) {
        if (errors.length === 1) setNotice({ type: 'error', text: errors[0] });
        else if (errors.length > 1) setNotice({ type: 'error', text: `${errors.length} istek başarısız: ${errors[0]}` });
        hydratedRef.current = true;
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load tab data lazily on first visit (race-safe: never strands tabLoading=true)
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (loadedTabs.current.has(activeTab)) {
      setTabLoading(false);
      return;
    }
    const seq = ++tabLoadSeq.current;
    setTabLoading(true);
    void loadTab(activeTab)
      .then((errors) => {
        if (seq !== tabLoadSeq.current) return;
        if (errors.length > 0) setNotice({ type: 'error', text: errors[0] });
      })
      .finally(() => {
        if (seq === tabLoadSeq.current) setTabLoading(false);
      });
  }, [activeTab, loadTab]);

  const handleRefresh = useCallback(async () => {
    setNotice(null);
    setTabLoading(true);
    const errors = (
      await Promise.all([
        loadDashboard(),
        ...(activeTab === 'dashboard' ? [] : [loadTab(activeTab).then((e) => e[0] || null)]),
      ])
    ).filter(Boolean) as string[];
    setTabLoading(false);
    if (errors.length > 0) setNotice({ type: 'error', text: errors[0] });
  }, [activeTab, loadDashboard, loadTab]);

  // Debounced reactive filters (only when that tab has already been opened)
  useEffect(() => {
    if (!hydratedRef.current || !loadedTabs.current.has('resources')) return;
    const t = window.setTimeout(() => {
      void loadResources().then((err) => {
        if (err) setNotice({ type: 'error', text: err });
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [loadResources]);

  useEffect(() => {
    if (!hydratedRef.current || !loadedTabs.current.has('history')) return;
    const t = window.setTimeout(() => {
      void loadArtifacts().then((err) => {
        if (err) setNotice({ type: 'error', text: err });
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [loadArtifacts]);

  useEffect(() => {
    if (!hydratedRef.current || !loadedTabs.current.has('logs')) return;
    const t = window.setTimeout(() => {
      void loadLogs().then((err) => {
        if (err) setNotice({ type: 'error', text: err });
      });
    }, 180);
    return () => window.clearTimeout(t);
  }, [loadLogs]);

  // Poll active job
  useEffect(() => {
    if (!activeJob || ['completed', 'failed', 'cancelled'].includes(activeJob.status)) return;
    const interval = window.setInterval(async () => {
      const res = await fetchJob(activeJob.id);
      if (res.success && res.data?.job) {
        setActiveJob(res.data.job);
        if (['completed', 'failed', 'cancelled'].includes(res.data.job.status)) {
          void loadDashboard();
          if (loadedTabs.current.has('history')) void loadArtifacts();
          if (loadedTabs.current.has('restore')) void loadRestoreCandidates();
          if (loadedTabs.current.has('logs')) void loadLogs();
        }
      }
    }, 1800);
    return () => window.clearInterval(interval);
  }, [activeJob, loadArtifacts, loadDashboard, loadLogs, loadRestoreCandidates]);

  useEffect(() => {
    if (!activeJob || !['completed', 'failed', 'cancelled'].includes(activeJob.status)) return;
    if (activeJob.action !== 'restore') return;

    if (activeJob.status === 'completed') {
      const relogin = Boolean(activeJob.result?.relogin_required);
      setRestoreProgress(100);
      setBusyKey(null);
      window.sessionStorage.removeItem('yedekleme_restore_in_progress');
      setNotice({
        type: 'success',
        text: relogin
          ? 'Geri yükleme tamamlandı. Tam veritabanı yenilendi — lütfen yeniden giriş yapın. Sonra kurum/şube seçip Öğrenciler sayfasını açın.'
          : 'Geri yükleme tamamlandı.',
      });
      if (relogin) {
        window.setTimeout(() => {
          window.location.href = '/login?restored=1';
        }, 1500);
      }
      return;
    }

    if (activeJob.status === 'failed') {
      window.sessionStorage.removeItem('yedekleme_restore_in_progress');
      setRestoreProgress(0);
      setBusyKey(null);
      const err = activeJob.error_message || activeJob.message || '';
      const cancelledBeforeRestore =
        err.includes('güvenlik yedeği') ||
        err.includes('Güvenlik yedeği') ||
        err.includes('devam eden bir yedekleme');
      setNotice({
        type: 'error',
        text: cancelledBeforeRestore
          ? `Geri yükleme başlamadan iptal edildi — mevcut veritabanı değiştirilmedi. ${err}`
          : errorText('Geri yükleme başarısız.', err),
      });
    }
  }, [activeJob]);

  useEffect(() => {
    if (!activeJob || activeJob.action !== 'create') return;
    if (pendingBackupJobId.current !== activeJob.id) return;
    if (!['completed', 'failed', 'cancelled'].includes(activeJob.status)) return;
    pendingBackupJobId.current = null;
    if (loadedTabs.current.has('schedule')) void loadSchedule();
    if (activeJob.status === 'completed') {
      setNotice({ type: 'success', text: 'Arka plandaki yedek tamamlandı.' });
    } else {
      setNotice({
        type: 'error',
        text: errorText('Arka plandaki yedek başarısız.', activeJob.error_message || activeJob.message),
      });
    }
  }, [activeJob, loadSchedule]);

  useEffect(() => {
    if (activeJob?.action === 'restore' && activeJob.status === 'running') {
      setBusyKey('restore');
      setRestoreProgress(activeJob.progress || 10);
    }
  }, [activeJob]);

  const prevTabFromUrl = useRef<TabKey | null>(tabFromUrl);
  useEffect(() => {
    if (tabFromUrl === prevTabFromUrl.current) return;
    prevTabFromUrl.current = tabFromUrl;
    if (tabFromUrl && TABS.some((t) => t.key === tabFromUrl)) {
      setActiveTab(tabFromUrl);
    }
  }, [tabFromUrl]);

  const applyBackupStart = (data: BackupStartResponse, label: string) => {
    setActiveJob(data.job);
    if (data.accepted || data.job.status === 'running') {
      pendingBackupJobId.current = data.job.id;
      setNotice({
        type: 'info',
        text: data.message || `${label} arka planda sürüyor. İlerleme iş kartında görünür; sayfadan ayrılabilirsiniz.`,
      });
    } else if (data.job.status === 'completed') {
      setNotice({ type: 'success', text: `Yedek tamamlandı: ${data.artifact.filename}` });
    } else {
      setNotice({
        type: 'error',
        text: `Yedek başarısız: ${data.job.error_message || data.job.message || 'bilinmeyen hata'}`,
      });
    }
    void loadDashboard();
    if (loadedTabs.current.has('history')) void loadArtifacts();
    if (loadedTabs.current.has('restore')) void loadRestoreCandidates();
    if (loadedTabs.current.has('logs')) void loadLogs();
  };

  const handleCreateBackup = async () => {
    setBusyKey('create');
    setNotice(null);
    setActiveJob({
      id: 0,
      artifact_id: null,
      action: 'create',
      status: 'running',
      phase: 'request',
      progress: 8,
      message: 'Yedekleme başlatılıyor...',
      result: {},
      error_message: '',
      started_at: new Date().toISOString(),
      finished_at: null,
    });

    const payload = {
      kind: manualForm.kind,
      resource_codes: manualForm.kind === 'selected' ? manualForm.resource_codes : undefined,
      encrypt: Boolean(manualForm.encrypt && encryptionUsable),
      compress: manualForm.compress,
    };
    if (payload.kind === 'selected' && !(payload.resource_codes && payload.resource_codes.length)) {
      setBusyKey(null);
      setActiveJob(null);
      setNotice({ type: 'error', text: 'Seçili kaynak yedeği için en az bir kaynak seçin.' });
      return;
    }
    const res = await createBackup(payload);
    setBusyKey(null);
    if (res.success && res.data) applyBackupStart(res.data, 'Yedekleme');
    else {
      setActiveJob(null);
      setNotice({ type: 'error', text: errorText('Yedek oluşturulamadı.', res.error) });
    }
  };

  const handleRetryBackup = async (artifact: BackupArtifact) => {
    setBusyKey('create');
    setNotice(null);
    const payload = {
      kind: artifact.kind,
      resource_codes: artifact.kind === 'selected' ? (artifact.resource_codes || []) : undefined,
      encrypt: Boolean(artifact.encrypted && encryptionUsable),
      compress: true,
    };
    const res = await createBackup(payload);
    setBusyKey(null);
    if (res.success && res.data) applyBackupStart(res.data, 'Yeniden denenen yedek');
    else setNotice({ type: 'error', text: errorText('Yedek yeniden başlatılamadı.', res.error) });
  };

  const handleSaveSchedule = async () => {
    if (!schedule) return;
    if (!Number.isFinite(schedule.max_artifacts) || schedule.max_artifacts < 1 || schedule.max_artifacts > 500) {
      setFormErrors((prev) => ({ ...prev, max_artifacts: '1–500 aralığında bir sayı girin.' }));
      setNotice({ type: 'error', text: 'En fazla arşiv sayısı 1–500 aralığında olmalıdır.' });
      return;
    }
    setFormErrors((prev) => ({ ...prev, max_artifacts: '' }));
    setBusyKey('schedule');
    const normalized = { ...schedule, enabled: schedule.frequency !== 'off' && schedule.enabled };
    const res = await updateSchedule(normalized);
    setBusyKey(null);
    if (res.success) {
      setNotice({ type: 'success', text: 'Otomatik yedekleme ayarları kaydedildi.' });
      void loadDashboard();
      void loadSchedule();
    } else setNotice({ type: 'error', text: errorText('Zamanlama kaydedilemedi.', res.error) });
  };

  const handleRunScheduleNow = async () => {
    setBusyKey('schedule-run');
    setNotice(null);
    const res = await runScheduleNow();
    setBusyKey(null);
    if (res.success && res.data) {
      if (res.data.schedule) setSchedule(res.data.schedule);
      applyBackupStart(res.data, 'Zamanlanmış yedek');
      void loadSchedule();
    } else {
      void loadSchedule();
      setNotice({ type: 'error', text: errorText('Zamanlanmış yedek çalıştırılamadı.', res.error) });
    }
  };

  const handleStopSchedule = async () => {
    if (!schedule) return;
    const ok = await askConfirm({
      title: 'Otomatik yedekleme durdurulsun mu?',
      message: 'Planlanan saatlerde bir daha yedek alınmaz. Mevcut yedekler silinmez.',
      confirmLabel: 'Durdur',
      danger: true,
    });
    if (!ok) return;
    setBusyKey('schedule-stop');
    setNotice(null);
    const res = await updateSchedule({ ...schedule, frequency: 'off', enabled: false });
    setBusyKey(null);
    if (res.success) {
      setSchedule(res.data?.schedule || { ...schedule, frequency: 'off', enabled: false });
      setNotice({ type: 'success', text: 'Otomatik yedekleme durduruldu (kapalı).' });
      void loadDashboard();
      void loadSchedule();
    } else setNotice({ type: 'error', text: errorText('Durdurulamadı.', res.error) });
  };

  const handleUploadBackup = async (file: File | null) => {
    if (!file) return;
    setBusyKey('upload');
    setNotice({
      type: 'info',
      text: `${file.name} yükleniyor (${formatBytes(file.size)}). Büyük yedeklerde bu birkaç dakika sürebilir; sayfayı kapatmayın.`,
    });
    const res = await uploadBackup(file);
    setBusyKey(null);
    if (res.success && res.data) {
      setRestoreArtifactId(res.data.artifact.id);
      switchTab('restore');
      setNotice({ type: 'success', text: `Yedek içe aktarıldı: ${res.data.artifact.filename}` });
      void loadRestoreCandidates();
      void loadDashboard();
      if (loadedTabs.current.has('history')) void loadArtifacts();
      if (loadedTabs.current.has('logs')) void loadLogs();
    } else setNotice({ type: 'error', text: errorText('Yedek yüklenemedi.', res.error) });
  };

  const validateEmails = (raw: string): string => {
    const list = raw
      .replace(/;/g, ',')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const bad = list.filter((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
    return bad.length > 0 ? `Geçersiz e-posta: ${bad.join(', ')}` : '';
  };

  const handleSaveSettings = async () => {
    if (!settings) return;
    if (settings.notify_enabled && settings.notify_emails.trim()) {
      const emailErr = validateEmails(settings.notify_emails);
      if (emailErr) {
        setFormErrors((prev) => ({ ...prev, notify_emails: emailErr }));
        setNotice({ type: 'error', text: emailErr });
        return;
      }
    }
    setFormErrors((prev) => ({ ...prev, notify_emails: '' }));
    setBusyKey('settings');
    const res = await updateSettings(settings);
    setBusyKey(null);
    if (res.success) {
      setNotice({ type: 'success', text: 'Yedekleme ayarları kaydedildi.' });
      void loadSettings();
      if (loadedTabs.current.has('schedule')) void loadSchedule();
      void loadDashboard();
    } else setNotice({ type: 'error', text: errorText('Ayarlar kaydedilemedi.', res.error) });
  };

  const handleTestNotificationEmail = async () => {
    if (!settings?.notify_emails?.trim()) {
      setFormErrors((prev) => ({ ...prev, notify_emails: 'En az bir bildirim e-postası girin.' }));
      setNotice({ type: 'error', text: 'Önce bildirim e-postası girin ve kaydedin.' });
      return;
    }
    const emailErr = validateEmails(settings.notify_emails);
    if (emailErr) {
      setFormErrors((prev) => ({ ...prev, notify_emails: emailErr }));
      setNotice({ type: 'error', text: emailErr });
      return;
    }
    setFormErrors((prev) => ({ ...prev, notify_emails: '' }));
    setBusyKey('settings-test-email');
    const res = await sendTestNotificationEmail(settings.notify_emails);
    setBusyKey(null);
    if (res.success && res.data?.sent) {
      setNotice({ type: 'success', text: `Test maili gönderildi: ${(res.data.recipients || []).join(', ')}` });
    } else setNotice({ type: 'error', text: errorText('Test maili gönderilemedi.', res.error) });
  };

  const handleResourcePatch = async (resource: BackupResource, data: Partial<BackupResource>) => {
    setBusyKey(`resource-${resource.id}`);
    const res = await patchResource(resource.id, data);
    setBusyKey(null);
    if (res.success && res.data?.resource) {
      setResources((items) => items.map((item) => (item.id === resource.id ? res.data!.resource : item)));
      setNotice({ type: 'success', text: 'Kaynak güncellendi.' });
    } else setNotice({ type: 'error', text: errorText('Kaynak güncellenemedi.', res.error) });
  };

  const handleDeactivateResource = async (resource: BackupResource) => {
    const ok = await askConfirm({
      title: 'Kaynak pasifleştirilsin mi?',
      message: `${resource.name} sonraki yedeklere dahil edilmez. Eski yedeklerdeki verisi korunur.`,
      confirmLabel: 'Pasifleştir',
      danger: true,
    });
    if (!ok) return;
    setBusyKey(`resource-${resource.id}`);
    const res = await deactivateResource(resource.id);
    setBusyKey(null);
    if (res.success && res.data?.resource) {
      setResources((items) => items.map((item) => (item.id === resource.id ? res.data!.resource : item)));
      setNotice({ type: 'success', text: 'Kaynak pasifleştirildi.' });
    } else setNotice({ type: 'error', text: errorText('Kaynak pasifleştirilemedi.', res.error) });
  };

  const handleSyncResources = async () => {
    setBusyKey('sync-resources');
    const res = await syncResources(false);
    setBusyKey(null);
    if (res.success) {
      setNotice({ type: 'success', text: 'Kaynak kayıtları eşitlendi.' });
      void loadResources();
      void loadDashboard();
    } else setNotice({ type: 'error', text: errorText('Kaynaklar eşitlenemedi.', res.error) });
  };

  const handleCreateResource = async () => {
    const nextErrs: Record<string, string> = {};
    if (!manualResource.code.trim()) nextErrs.resource_code = 'Kaynak kodu zorunludur.';
    if (!manualResource.name.trim()) nextErrs.resource_name = 'Kaynak adı zorunludur.';
    if (Object.keys(nextErrs).length > 0) {
      setFormErrors((prev) => ({ ...prev, ...nextErrs }));
      setNotice({ type: 'error', text: 'Kaynak kodu ve adı zorunludur.' });
      return;
    }
    setFormErrors((prev) => ({ ...prev, resource_code: '', resource_name: '' }));
    setBusyKey('create-resource');
    const res = await createResource(manualResource);
    setBusyKey(null);
    if (res.success) {
      setNotice({ type: 'success', text: 'Manuel kaynak eklendi.' });
      setManualResource(emptyManualResource);
      void loadResources();
      void loadDashboard();
    } else setNotice({ type: 'error', text: errorText('Kaynak eklenemedi.', res.error) });
  };

  const handleDownload = async (artifact: BackupArtifact) => {
    setBusyKey(`download-${artifact.id}`);
    try {
      await downloadBackup(artifact.id, artifact.filename);
      setNotice({ type: 'success', text: 'Yedek indirme başlatıldı.' });
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Yedek indirilemedi.' });
    } finally {
      setBusyKey(null);
    }
  };

  const handlePreview = async (artifact: BackupArtifact) => {
    setBusyKey(`preview-${artifact.id}`);
    const res = await previewBackup(artifact.id);
    setBusyKey(null);
    if (res.success && res.data) {
      setPreviewArtifact(artifact);
      setPreviewData(res.data);
      setNotice({ type: 'info', text: 'Ön izleme paneli güncellendi.' });
    } else setNotice({ type: 'error', text: errorText('Ön izleme alınamadı.', res.error) });
  };

  const handleVerify = async (artifact: BackupArtifact) => {
    setBusyKey(`verify-${artifact.id}`);
    const res = await verifyBackup(artifact.id);
    setBusyKey(null);
    const valid = getRecordValue(res.data, 'valid');
    if (res.success && valid !== false) {
      setNotice({ type: 'success', text: 'Yedek doğrulaması başarılı.' });
      if (loadedTabs.current.has('logs')) void loadLogs();
    } else setNotice({ type: 'error', text: errorText('Yedek doğrulanamadı.', res.error) });
  };

  const handleDeleteBackup = async (artifact: BackupArtifact) => {
    const ok = await askConfirm({
      title: 'Yedek silinsin mi?',
      message: `${artifact.filename} kalıcı olarak silinir. Bu işlem geri alınamaz.`,
      confirmLabel: 'Sil',
      danger: true,
    });
    if (!ok) return;
    setBusyKey(`delete-${artifact.id}`);
    const res = await deleteBackup(artifact.id);
    setBusyKey(null);
    if (res.success) {
      setNotice({ type: 'success', text: 'Yedek silindi.' });
      if (artifacts.length <= 1 && historyPage > 1) setHistoryPage((p) => Math.max(1, p - 1));
      else void loadArtifacts();
      if (restoreArtifactId === artifact.id) setRestoreArtifactId('');
      if (loadedTabs.current.has('restore')) void loadRestoreCandidates();
      void loadDashboard();
      if (loadedTabs.current.has('logs')) void loadLogs();
    } else setNotice({ type: 'error', text: errorText('Yedek silinemedi.', res.error) });
  };

  const selectForRestore = (artifact: BackupArtifact) => {
    setRestoreArtifactId(artifact.id);
    setAnalyzeData(null);
    setDryRunData(null);
    setRestoreConfirm('');
    switchTab('restore');
  };

  const handleAnalyze = async () => {
    if (!restoreArtifactId) return;
    setBusyKey('analyze');
    const res = await analyzeBackup(restoreArtifactId);
    setBusyKey(null);
    if (res.success && res.data) {
      setAnalyzeData(res.data);
      setNotice({ type: 'success', text: 'Yedek analizi tamamlandı.' });
    } else setNotice({ type: 'error', text: errorText('Yedek analiz edilemedi.', res.error) });
  };

  const handleDryRun = async () => {
    if (!restoreArtifactId) return;
    setBusyKey('dry-run');
    const res = await dryRunBackup(restoreArtifactId);
    setBusyKey(null);
    if (res.success && res.data) {
      setDryRunData(res.data);
      setNotice({ type: 'success', text: 'Deneme geri yükleme kontrolü tamamlandı.' });
    } else setNotice({ type: 'error', text: errorText('Deneme geri yükleme başarısız.', res.error) });
  };

  const handleRestore = async () => {
    if (!restoreArtifactId || restoreConfirm !== 'RESTORE') return;
    const ok = await askConfirm({
      title: 'Geri yükleme başlatılsın mı?',
      message:
        'Mevcut veriler seçilen yedekle değiştirilir. Başlamadan önce otomatik güvenlik yedeği alınır; ' +
        'yedek geçmişi, zamanlama ve ayarlar korunur.',
      confirmLabel: 'Geri yüklemeyi başlat',
      danger: true,
    });
    if (!ok) return;
    setBusyKey('restore');
    setRestoreProgress(8);
    setNotice(null);
    window.sessionStorage.setItem('yedekleme_restore_in_progress', '1');
    const res = await restoreBackup(restoreArtifactId, restoreConfirm);
    if (res.success && res.data?.job) {
      setActiveJob(res.data.job);
      setRestoreConfirm('');
      setNotice({
        type: 'success',
        text: res.data.message || 'Geri yükleme başlatıldı. İlerleme aşağıdaki iş kartında görünür. Tamamlanınca yeniden giriş gerekebilir.',
      });
      if (loadedTabs.current.has('logs')) void loadLogs();
      return;
    }
    window.sessionStorage.removeItem('yedekleme_restore_in_progress');
    setRestoreProgress(0);
    setBusyKey(null);
    setNotice({ type: 'error', text: errorText('Geri yükleme başlatılamadı.', res.error) });
  };

  const handleCleanupStaleJobs = async () => {
    const ok = await askConfirm({
      title: 'Takılı işler temizlensin mi?',
      message: '15 dakikadır ilerlemeyen ve sahibi çalışmayan işler iptal edilir. Çalışan iş etkilenmez.',
      confirmLabel: 'Temizle',
    });
    if (!ok) return;
    setBusyKey('cleanup-jobs');
    const res = await cleanupStaleJobs(15);
    setBusyKey(null);
    if (res.success) {
      setNotice({
        type: 'success',
        text: `${res.data?.cleaned_jobs ?? 0} takılı iş temizlendi. Geri yüklemeyi tekrar deneyebilirsiniz.`,
      });
      setActiveJob(null);
      void loadDashboard();
      if (loadedTabs.current.has('history')) void loadArtifacts();
      if (loadedTabs.current.has('restore')) void loadRestoreCandidates();
      if (loadedTabs.current.has('logs')) void loadLogs();
    } else setNotice({ type: 'error', text: errorText('Takılı işler temizlenemedi.', res.error) });
  };

  const handlePurge = async () => {
    const minKeep = dashboard?.retention?.min_keep ?? 0;
    const ok = await askConfirm({
      title: 'Saklama kuralını şimdi uygula',
      message:
        `Süresi dolan yedekler kalıcı olarak silinir. Kayıtsız arşivler önce geçmişe eklenir.` +
        (minKeep > 0 ? ` En yeni ${minKeep} başarılı veritabanı yedeği her durumda korunur.` : ''),
      confirmLabel: 'Uygula',
      danger: true,
    });
    if (!ok) return;
    setBusyKey('purge');
    const res = await purgeBackups();
    setBusyKey(null);
    if (res.success && res.data) {
      const adopted = res.data.adopted ? `, ${res.data.adopted} arşiv geçmişe eklendi` : '';
      setNotice({ type: 'success', text: `Saklama uygulandı: ${res.data.deleted ?? 0} yedek silindi${adopted}.` });
      void loadDashboard();
      if (loadedTabs.current.has('history')) void loadArtifacts();
      if (loadedTabs.current.has('restore')) void loadRestoreCandidates();
      if (loadedTabs.current.has('logs')) void loadLogs();
    } else setNotice({ type: 'error', text: errorText('Saklama kuralı uygulanamadı.', res.error) });
  };

  const handleCancelJob = async (job: BackupJob) => {
    const ok = await askConfirm({
      title: 'İş iptal edilsin mi?',
      message: `"${job.message || 'Bu iş'}" durdurulur.`,
      confirmLabel: 'İptal et',
      danger: true,
    });
    if (!ok) return;
    setBusyKey(`cancel-job-${job.id}`);
    const res = await cancelJob(job.id);
    setBusyKey(null);
    if (res.success && res.data?.cancelled) {
      setNotice({ type: 'success', text: 'İş iptal edildi. Geri yüklemeyi tekrar deneyebilirsiniz.' });
      if (activeJob?.id === job.id) setActiveJob(null);
      void loadDashboard();
      if (loadedTabs.current.has('history')) void loadArtifacts();
      if (loadedTabs.current.has('restore')) void loadRestoreCandidates();
      if (loadedTabs.current.has('logs')) void loadLogs();
    } else setNotice({ type: 'error', text: errorText('İş iptal edilemedi.', res.error) });
  };

  const selectedRestoreArtifact = useMemo(
    () => restoreCandidates.find((a) => a.id === restoreArtifactId) || artifacts.find((a) => a.id === restoreArtifactId),
    [artifacts, restoreArtifactId, restoreCandidates],
  );

  const schemaCompat = (analyzeData?.schema_compatibility || null) as SchemaCompat | null;

  const kindOptions = useMemo(() => Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label })), []);
  const scheduleKindOptions = useMemo(
    () =>
      Object.entries(KIND_LABELS)
        .filter(([value]) => value !== 'selected' || schedule?.kind === 'selected')
        .map(([value, label]) => ({ value, label })),
    [schedule?.kind],
  );
  const frequencyOptions = useMemo(() => Object.entries(FREQUENCY_LABELS).map(([value, label]) => ({ value, label })), []);
  const resourceTypeFilterOptions = useMemo(
    () => [{ value: '', label: 'Tüm türler' }, ...resourceTypes.map((t) => ({ value: t.value, label: t.label }))],
    [resourceTypes],
  );
  const resourceCreateTypeOptions = useMemo(
    () =>
      resourceTypes.some((t) => t.value === 'other')
        ? resourceTypes.map((t) => ({ value: t.value, label: t.label }))
        : [...resourceTypes.map((t) => ({ value: t.value, label: t.label })), { value: 'other', label: 'Diğer' }],
    [resourceTypes],
  );
  const resourceActiveOptions = useMemo(
    () => [
      { value: '', label: 'Tüm durumlar' },
      { value: 'true', label: 'Aktif' },
      { value: 'false', label: 'Pasif' },
    ],
    [],
  );
  const historyStatusOptions = useMemo(
    () => [{ value: '', label: 'Tüm durumlar' }, ...Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label }))],
    [],
  );
  const historyKindOptions = useMemo(
    () => [{ value: '', label: 'Tüm türler' }, ...Object.entries(KIND_LABELS).map(([value, label]) => ({ value, label }))],
    [],
  );
  const restoreSelectOptions = useMemo(
    () => [
      { value: '', label: 'Yedek seçin' },
      ...restoreCandidates.map((artifact) => ({
        value: String(artifact.id),
        label: `${artifact.filename} · ${formatDate(artifact.started_at)}`,
      })),
    ],
    [restoreCandidates],
  );
  const logsActionOptions = useMemo(
    () => [{ value: '', label: 'Tüm işlemler' }, ...Object.entries(ACTION_LABELS).map(([value, label]) => ({ value, label }))],
    [],
  );
  const logsSuccessOptions = useMemo(
    () => [
      { value: '', label: 'Tüm sonuçlar' },
      { value: 'success', label: 'Başarılı' },
      { value: 'error', label: 'Hatalı' },
    ],
    [],
  );

  const exportLogsHref = useMemo(
    () => logsExportUrl({ action: logsAction, success: logsSuccess, q: logsQuery.trim() }),
    [logsAction, logsQuery, logsSuccess],
  );

  return (
    <div className="yedekleme-page">
      <header className="yedekleme-hero">
        <div className="yedekleme-hero-left">
          <div className="yedekleme-hero-icon" aria-hidden="true">
            <Database size={24} />
          </div>
          <div>
            <h1>Platform Yedekleme</h1>
            <p>Veritabanı, medya ve yapılandırma arşiv yönetimi</p>
          </div>
        </div>
        <button
          type="button"
          className="yedekleme-btn"
          onClick={() => void handleRefresh()}
          disabled={loading || tabLoading || Boolean(busyKey)}
        >
          <RefreshCw size={14} />
          <span>Yenile</span>
        </button>
      </header>

      {notice && (
        <div className={cls('yedekleme-notice', `yedekleme-notice--${notice.type}`)} role={notice.type === 'error' ? 'alert' : 'status'}>
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label="Mesajı kapat">×</button>
        </div>
      )}

      <nav className="yedekleme-tabs" role="tablist" aria-label="Yedekleme sekmeleri">
        {TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.key}
            className={cls('yedekleme-tab', activeTab === tab.key && 'is-active')}
            onClick={() => switchTab(tab.key)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      {loading || tabLoading ? (
        <section className="yedekleme-card yedekleme-empty" role="status" aria-live="polite">
          Yedekleme verileri yükleniyor…
        </section>
      ) : (
        <>
          {activeTab === 'dashboard' && (
            <section className="yedekleme-section">
              <div className="yedekleme-grid yedekleme-grid--metrics">
                <MetricCard label="Toplam yedek" value={String(dashboard?.total_backups ?? 0)} detail="Tamamlanmış arşiv" />
                <MetricCard label="Toplam boyut" value={formatBytes(dashboard?.total_size_bytes ?? 0)} detail={dashboard?.config.local_root || 'Yerel depolama'} />
                <MetricCard
                  label="Otomatik durum"
                  value={dashboard?.schedule.enabled ? 'Aktif' : 'Kapalı'}
                  detail={
                    dashboard?.schedule.enabled
                      ? `${FREQUENCY_LABELS[dashboard.schedule.frequency] || dashboard.schedule.frequency} ${formatScheduleTime(dashboard.schedule.hour, dashboard.schedule.minute)}`
                      : 'Zamanlama yok'
                  }
                  tone={dashboard?.schedule.enabled ? 'success' : 'muted'}
                />
                <MetricCard
                  label="Son otomatik çalışma"
                  value={
                    dashboard?.schedule.last_run_status === 'completed'
                      ? 'Başarılı'
                      : dashboard?.schedule.last_run_status === 'failed'
                        ? 'Başarısız'
                        : dashboard?.schedule.last_run_at
                          ? (STATUS_LABELS[dashboard.schedule.last_run_status || ''] || dashboard.schedule.last_run_status || '—')
                          : 'Henüz yok'
                  }
                  detail={
                    dashboard?.schedule.last_run_at
                      ? formatDate(dashboard.schedule.last_run_at)
                      : 'Şimdi Çalıştır veya cron sonrası görünür'
                  }
                  tone={
                    dashboard?.schedule.last_run_status === 'completed'
                      ? 'success'
                      : dashboard?.schedule.last_run_status === 'failed'
                        ? 'danger'
                        : 'muted'
                  }
                />
                <MetricCard
                  label="Son başarılı işlem"
                  value={ACTION_LABELS[dashboard?.last_success.action || ''] || dashboard?.last_success.action || '-'}
                  detail={formatDate(dashboard?.last_success.created_at)}
                  tone="success"
                />
                {dashboard?.disk && (
                  <MetricCard
                    label="Yedek diski"
                    value={`${formatBytes(dashboard.disk.free_bytes)} boş`}
                    detail={`${formatBytes(dashboard.disk.used_bytes)} / ${formatBytes(dashboard.disk.total_bytes)} dolu`}
                    tone={dashboard.disk.free_bytes < dashboard.disk.total_bytes * 0.1 ? 'danger' : 'default'}
                  />
                )}
                {dashboard?.automation?.enabled && (
                  <MetricCard
                    label="Zamanlayıcı"
                    value={dashboard.automation.scheduler_ok ? 'Çalışıyor' : 'Sinyal yok'}
                    detail={`Son kontrol: ${formatAge(dashboard.automation.scheduler_age_seconds)}`}
                    tone={dashboard.automation.scheduler_ok && !dashboard.automation.overdue ? 'success' : 'danger'}
                  />
                )}
              </div>

              <div className="yedekleme-grid yedekleme-grid--two">
                <article className="yedekleme-summary-card">
                  <div className="yedekleme-summary-head">
                    <span className="yedekleme-summary-label">Son Yedek</span>
                    {dashboard?.latest_backup && <StatusBadge status={dashboard.latest_backup.status} />}
                  </div>
                  <div className="yedekleme-summary-value">
                    {dashboard?.latest_backup?.filename || 'Henüz tamamlanmış yedek yok'}
                  </div>
                  <p className="yedekleme-summary-detail">
                    {dashboard?.latest_backup
                      ? `${formatDate(dashboard.latest_backup.started_at)} · ${formatBytes(dashboard.latest_backup.size_bytes)}`
                      : 'İlk yedeği Manuel Yedek sekmesinden oluşturabilirsiniz.'}
                  </p>
                </article>

                <article
                  className={cls(
                    'yedekleme-summary-card',
                    Boolean(dashboard?.last_error.error_message && !dashboard.last_error.resolved) && 'is-danger',
                  )}
                >
                  <div className="yedekleme-summary-head">
                    <span className="yedekleme-summary-label">
                      {dashboard?.last_error.resolved ? 'Son Hata (Giderildi)' : 'Son Hata'}
                    </span>
                    {dashboard?.last_error.error_message ? (
                      <span className={cls('yedekleme-badge', dashboard.last_error.resolved ? 'yedekleme-badge--neutral' : 'yedekleme-badge--danger')}>
                        {dashboard.last_error.resolved ? 'Giderildi' : 'Açık'}
                      </span>
                    ) : (
                      <span className="yedekleme-badge yedekleme-badge--success">Temiz</span>
                    )}
                  </div>
                  <div className="yedekleme-summary-value">
                    {dashboard?.last_error.error_message || 'Kayıtlı hata yok'}
                  </div>
                  <p className="yedekleme-summary-detail">
                    {dashboard?.last_error.created_at
                      ? `${formatDate(dashboard.last_error.created_at)}${dashboard.last_error.resolved ? ' · sonrasında başarılı işlem var' : ''}`
                      : 'Tüm yedekleme işlemleri sorunsuz.'}
                  </p>
                </article>
              </div>

              {(dashboard?.automation?.warnings?.length ?? 0) > 0 && (
                <div className="yedekleme-callout yedekleme-callout--danger" role="alert">
                  <strong>Otomatik yedek uyarısı</strong>
                  {dashboard!.automation!.warnings.map((warning) => (
                    <p key={warning}>{warning}</p>
                  ))}
                </div>
              )}

              {(dashboard?.active_jobs?.length ?? 0) > 0 && (
                <Panel title="Devam Eden İşler" description="Yedekleme veya geri yükleme sürüyorsa ilerleme burada görünür">
                  <div className="yedekleme-stack">
                    {dashboard!.active_jobs!.map((job) => (
                      <JobProgress key={job.id} job={job} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${job.id}`} />
                    ))}
                    <button type="button" className="yedekleme-btn" onClick={handleCleanupStaleJobs} disabled={busyKey === 'cleanup-jobs'}>
                      Takılı işleri temizle
                    </button>
                  </div>
                </Panel>
              )}

              <div className="yedekleme-grid yedekleme-grid--two">
                <Panel title="Son Yedek Detayı" description="En güncel tamamlanmış arşiv">
                  {dashboard?.latest_backup ? (
                    <div className="yedekleme-stack">
                      <div className="yedekleme-title-row">
                        <strong>{dashboard.latest_backup.filename}</strong>
                        <StatusBadge status={dashboard.latest_backup.status} />
                      </div>
                      <KeyValue label="Tür" value={KIND_LABELS[dashboard.latest_backup.kind] || dashboard.latest_backup.kind} />
                      <KeyValue label="Boyut" value={formatBytes(dashboard.latest_backup.size_bytes)} />
                      <KeyValue label="Şifreli" value={dashboard.latest_backup.encrypted ? 'Evet' : 'Hayır'} />
                      <KeyValue label="Doğrulama Kodu (SHA-256)" value={dashboard.latest_backup.checksum || '-'} mono />
                      <button
                        type="button"
                        className="yedekleme-btn yedekleme-btn--primary"
                        onClick={() => handleDownload(dashboard.latest_backup!)}
                        disabled={busyKey === `download-${dashboard.latest_backup.id}`}
                      >
                        Son Yedeği İndir
                      </button>
                    </div>
                  ) : (
                    <EmptyState text="Henüz tamamlanmış yedek yok." />
                  )}
                </Panel>

                <Panel title="Sistem Özeti" description="Kaynak ve ayar durumu">
                  <div className="yedekleme-stack">
                    <KeyValue label="Aktif kaynak" value={`${dashboard?.resources.active ?? 0} / ${dashboard?.resources.total ?? 0}`} />
                    <KeyValue label="Format" value={dashboard?.config.format_version || '2.0'} />
                    <KeyValue label="Şifreleme anahtarı" value={dashboard?.config.encryption_key_available ? 'Hazır' : 'Eksik'} />
                    <KeyValue label="Anahtar izi" value={dashboard?.config.key_fingerprint || '-'} mono />
                    <KeyValue
                      label="Uzak depo (S3)"
                      value={
                        dashboard?.remote?.enabled
                          ? `Etkin${dashboard.remote.bucket ? ` (${dashboard.remote.bucket})` : ''}`
                          : 'Kapalı (yalnız yerel disk)'
                      }
                    />
                    <KeyValue
                      label="Korunan en az yedek"
                      value={dashboard?.retention?.min_keep ? `${dashboard.retention.min_keep} başarılı veritabanı yedeği` : 'Kapalı'}
                    />
                    <div className="yedekleme-actions">
                      <button className="yedekleme-btn yedekleme-btn--primary" type="button" onClick={() => switchTab('manual')}>
                        Manuel Yedek Oluştur
                      </button>
                      <button className="yedekleme-btn" type="button" onClick={handlePurge} disabled={busyKey === 'purge'}>
                        {busyKey === 'purge' ? 'Uygulanıyor…' : 'Saklama kuralını uygula'}
                      </button>
                    </div>
                  </div>
                </Panel>
              </div>
            </section>
          )}

          {activeTab === 'manual' && (
            <section className="yedekleme-grid yedekleme-grid--two">
              <Panel title="Manuel Yedek" description="İstediğiniz yedek türünü ve kaynakları seçin">
                <div className="yedekleme-stack">
                  <div className="yedekleme-form-grid">
                    <div className="yedekleme-field">
                      <span>Yedek türü</span>
                      <PortalSelect
                        ariaLabel="Yedek türü"
                        value={manualForm.kind}
                        onChange={(value) => setManualForm((form) => ({ ...form, kind: value }))}
                        options={kindOptions}
                      />
                    </div>
                    <label className="yedekleme-check">
                      <input
                        type="checkbox"
                        checked={manualForm.encrypt && encryptionUsable}
                        disabled={!encryptionUsable}
                        onChange={(event) => setManualForm((form) => ({ ...form, encrypt: event.target.checked }))}
                      />
                      Şifrele (AES-256)
                    </label>
                    <label className="yedekleme-check">
                      <input
                        type="checkbox"
                        checked={manualForm.compress}
                        onChange={(event) => setManualForm((form) => ({ ...form, compress: event.target.checked }))}
                      />
                      Sıkıştır
                    </label>
                  </div>
                  {!dashboard?.config.encryption_key_available ? (
                    <p className="yedekleme-help">
                      Şifreleme için sunucuda <code>BACKUP_ENCRYPTION_KEY</code> tanımlı olmalı.
                    </p>
                  ) : settings?.encryption_enabled === false ? (
                    <p className="yedekleme-help">Şifreleme Ayarlar sekmesinde kapalı.</p>
                  ) : null}

                  <label className="yedekleme-field">
                    <span>Kaynaklar</span>
                    <select
                      className="yedekleme-multiselect"
                      multiple
                      value={manualForm.resource_codes}
                      onChange={(event) => {
                        const selected = Array.from(event.target.selectedOptions).map((option) => option.value);
                        setManualForm((form) => ({ ...form, resource_codes: selected }));
                      }}
                    >
                      {resources.filter((resource) => resource.is_active).map((resource) => (
                        <option key={resource.code} value={resource.code}>
                          {resource.name} ({resource.code})
                        </option>
                      ))}
                    </select>
                    <small>Seçili kaynaklar türünde zorunludur; diğer türlerde kapsamı daraltmak için kullanılabilir.</small>
                  </label>

                  <div className="yedekleme-actions">
                    <button
                      className="yedekleme-btn yedekleme-btn--primary"
                      type="button"
                      onClick={handleCreateBackup}
                      disabled={busyKey === 'create' || (manualForm.kind === 'selected' && manualForm.resource_codes.length === 0)}
                    >
                      {busyKey === 'create' ? 'Başlatılıyor…' : 'Yedek Oluştur'}
                    </button>
                  </div>
                  <p className="yedekleme-help">Büyük yedekler arka planda sürer; sayfadan ayrılsanız da tamamlanır.</p>
                </div>
              </Panel>

              <Panel title="İş Durumu" description="Oluşturma ilerlemesi">
                {activeJob ? (
                  <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                ) : (
                  <EmptyState text="Henüz çalışan yedekleme işi yok." />
                )}
              </Panel>
            </section>
          )}

          {activeTab === 'schedule' && (
            <section className="yedekleme-grid yedekleme-grid--two">
              <Panel title="Otomatik Yedekleme" description="Zamanlama ve saklama ayarları">
                {schedule ? (
                  <div className="yedekleme-form-grid">
                    <div className="yedekleme-field">
                      <span>Sıklık</span>
                      <PortalSelect
                        ariaLabel="Sıklık"
                        value={schedule.frequency}
                        onChange={(value) =>
                          setSchedule((current) =>
                            current ? { ...current, frequency: value, enabled: value !== 'off' } : current,
                          )
                        }
                        options={frequencyOptions}
                      />
                    </div>
                    <div className="yedekleme-field">
                      <span>Yedek türü</span>
                      <PortalSelect
                        ariaLabel="Zamanlanmış yedek türü"
                        value={schedule.kind}
                        onChange={(value) => setSchedule({ ...schedule, kind: value })}
                        options={scheduleKindOptions}
                      />
                    </div>
                    <label className="yedekleme-field yedekleme-field--full">
                      <span>Çalışma saati (24 saat)</span>
                      <input
                        type="time"
                        step={60}
                        value={formatScheduleClock(schedule.hour, schedule.minute)}
                        onChange={(event) => {
                          const parsed = parseTimeInputValue(event.target.value);
                          if (!parsed) return;
                          setSchedule({ ...schedule, hour: parsed.hour, minute: parsed.minute });
                        }}
                      />
                      <small>
                        Sunucu yerel saati · seçili: {formatScheduleTime(schedule.hour, schedule.minute)} — örn. 03:00 gece, 15:00 öğleden sonra
                      </small>
                    </label>
                    <label className="yedekleme-field">
                      <span>En fazla arşiv</span>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        aria-invalid={Boolean(formErrors.max_artifacts)}
                        value={schedule.max_artifacts}
                        onChange={(event) => {
                          setSchedule({ ...schedule, max_artifacts: Number(event.target.value) });
                          if (formErrors.max_artifacts) setFormErrors((prev) => ({ ...prev, max_artifacts: '' }));
                        }}
                      />
                      {formErrors.max_artifacts && <span className="yedekleme-field-error">{formErrors.max_artifacts}</span>}
                    </label>
                    <label className="yedekleme-check">
                      <input
                        type="checkbox"
                        checked={schedule.auto_delete_old}
                        onChange={(event) => setSchedule({ ...schedule, auto_delete_old: event.target.checked })}
                      />
                      {schedule.max_age_days
                        ? `${schedule.max_age_days} gün içindeki fazla kopyaları da sil`
                        : 'Eski arşivleri otomatik sil'}
                    </label>
                    <label className="yedekleme-check yedekleme-field--full">
                      <input
                        type="checkbox"
                        checked={schedule.encrypt && encryptionUsable}
                        disabled={!encryptionUsable}
                        onChange={(event) => setSchedule({ ...schedule, encrypt: event.target.checked })}
                      />
                      Otomatik yedekleri şifrele{!encryptionUsable && ' (anahtar veya ayar kapalı)'}
                    </label>
                    <div className="yedekleme-actions yedekleme-field--full">
                      <button type="button" className="yedekleme-btn yedekleme-btn--primary" onClick={handleSaveSchedule} disabled={busyKey === 'schedule'}>
                        {busyKey === 'schedule' ? 'Kaydediliyor…' : 'Zamanlamayı Kaydet'}
                      </button>
                      <button type="button" className="yedekleme-btn" onClick={handleRunScheduleNow} disabled={busyKey === 'schedule-run'}>
                        {busyKey === 'schedule-run' ? 'Başlatılıyor…' : 'Şimdi Çalıştır'}
                      </button>
                      {schedule.frequency !== 'off' && schedule.enabled && (
                        <button type="button" className="yedekleme-btn yedekleme-btn--danger" onClick={handleStopSchedule} disabled={busyKey === 'schedule-stop'}>
                          {busyKey === 'schedule-stop' ? 'Durduruluyor…' : 'Otomatiği Durdur'}
                        </button>
                      )}
                    </div>
                    <p className="yedekleme-help yedekleme-field--full">
                      {schedule.max_age_days
                        ? `${schedule.max_age_days} günden eski günlük yedekler her gece 04:00’te ve her başarılı otomatik yedekten sonra silinir.${dashboard?.retention?.min_keep ? ` Yedekler art arda başarısız olsa da en yeni ${dashboard.retention.min_keep} başarılı veritabanı yedeği korunur.` : ''} Haftalık medya yedeği bu süreye girmez; son 2 kopya, en fazla 21 gün tutulur. Aynı turda eski sistem logları, hata kayıtları ve ${schedule.chat_attachment_days || 30} günden eski sohbet eki dosyaları da temizlenir. Sohbet metni kalır.`
                        : 'Yaş sınırı kapalı; yedekler yalnızca sayı sınırına göre silinir.'}
                      {' '}Gelecekteki otomatik çalıştırmaları durdurmak için <strong>Otomatiği Durdur</strong> veya sıklığı <strong>Kapalı</strong> yapıp kaydedin.
                    </p>
                  </div>
                ) : (
                  <EmptyState text="Zamanlama bilgisi yüklenemedi." />
                )}
              </Panel>
              <Panel title="Çalışma Bilgisi" description="Son sonuç ve cron">
                <div className="yedekleme-stack">
                  <div
                    className={cls(
                      'yedekleme-callout',
                      schedule?.last_run_status === 'completed' && 'yedekleme-callout--success',
                      schedule?.last_run_status === 'failed' && 'yedekleme-callout--danger',
                      !schedule?.last_run_at && 'yedekleme-callout--muted',
                    )}
                  >
                    <strong>Son çalışma sonucu</strong>
                    {!schedule?.last_run_at ? (
                      <p>Henüz otomatik veya “Şimdi Çalıştır” ile bir çalışma yok.</p>
                    ) : (
                      <>
                        <p>
                          <StatusBadge status={schedule.last_run_status || 'pending'} /> {formatDate(schedule.last_run_at)}
                        </p>
                        <p>{schedule.last_run_message || '-'}</p>
                        {schedule.last_run_artifact && (
                          <p>
                            Dosya: <code>{schedule.last_run_artifact.filename}</code> ({formatBytes(schedule.last_run_artifact.size_bytes || 0)})
                          </p>
                        )}
                      </>
                    )}
                  </div>
                  {activeJob && (
                    <div className="yedekleme-callout">
                      <strong>Bu oturumdaki iş</strong>
                      <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                    </div>
                  )}
                  <KeyValue label="Plan durumu" value={schedule?.enabled && schedule.frequency !== 'off' ? 'Aktif' : 'Kapalı'} />
                  <KeyValue label="Zamanlayıcı son kontrol" value={formatAge(dashboard?.automation?.scheduler_age_seconds)} />
                  <KeyValue label="Sonraki çalışma" value={formatDate(dashboard?.automation?.next_run_at)} />
                  <KeyValue
                    label="Plan"
                    value={
                      schedule && schedule.frequency !== 'off'
                        ? `${FREQUENCY_LABELS[schedule.frequency] || schedule.frequency} ${formatScheduleTime(schedule.hour, schedule.minute)}`
                        : '-'
                    }
                  />
                  {(dashboard?.automation?.warnings?.length ?? 0) > 0 && (
                    <div className="yedekleme-callout yedekleme-callout--danger">
                      {dashboard!.automation!.warnings.map((warning) => (
                        <p key={warning}>{warning}</p>
                      ))}
                    </div>
                  )}
                  <p className="yedekleme-help">
                    Saat 24 saat formatındadır (00–23), sunucu saati Europe/Istanbul. Zamanlayıcı 5 dakikada bir kontrol eder; başarısız deneme 15 dakika sonra yeniden denenir.
                  </p>
                  <KeyValue label="Sunucu (systemd)" value="sudo ./backend/scripts/install-backup-cron.sh" mono />
                  <KeyValue label="Docker production" value="communication-cron servisi (otomatik)" />
                  <KeyValue label="Docker geliştirme" value="docker compose -f docker-compose.dev.yml --profile backup up -d backup-scheduler" mono />
                </div>
              </Panel>
            </section>
          )}

          {activeTab === 'resources' && (
            <section className="yedekleme-section">
              <Panel title="Kaynaklar" description="Yedeklenecek sistem kaynakları">
                <div className="yedekleme-toolbar">
                  <div className="yedekleme-search-wrap">
                    <Search size={15} aria-hidden="true" />
                    <input
                      className="yedekleme-input"
                      aria-label="Kaynak ara"
                      value={resourceQuery}
                      onChange={(event) => setResourceQuery(event.target.value)}
                      placeholder="Kaynak ara…"
                    />
                  </div>
                  <PortalSelect
                    ariaLabel="Kaynak türü filtresi"
                    size="sm"
                    value={resourceType}
                    onChange={setResourceType}
                    options={resourceTypeFilterOptions}
                  />
                  <PortalSelect
                    ariaLabel="Kaynak durum filtresi"
                    size="sm"
                    value={resourceActive}
                    onChange={setResourceActive}
                    options={resourceActiveOptions}
                  />
                  <button type="button" className="yedekleme-btn yedekleme-btn--primary" onClick={handleSyncResources} disabled={busyKey === 'sync-resources'}>
                    {busyKey === 'sync-resources' ? 'Eşitleniyor…' : 'Kaynakları Eşitle'}
                  </button>
                </div>
                <div className="yedekleme-table-wrap yedekleme-table-wrap--resources">
                  <table className="yedekleme-table yedekleme-rtable">
                    <thead>
                      <tr>
                        <th>Ad</th>
                        <th>Tür</th>
                        <th>Açıklama</th>
                        <th>Aktif</th>
                        <th>Varsayılan</th>
                        <th>Şifrele</th>
                        <th>Sıkıştır</th>
                        <th>Öncelik</th>
                        <th>Geri yüklenir</th>
                        <th>İşlem</th>
                      </tr>
                    </thead>
                    <tbody>
                      {resources.map((resource) => (
                        <tr key={resource.id}>
                          <td className="is-primary" data-label="Ad">
                            <strong>{resource.name}</strong>
                            <small>{resource.code}</small>
                          </td>
                          <td data-label="Tür"><span className="yedekleme-badge yedekleme-badge--neutral">{resource.resource_type}</span></td>
                          <td className="is-block yedekleme-table-description" data-label="Açıklama">{resource.description || '-'}</td>
                          {([
                            ['is_active', 'Aktif'],
                            ['is_default', 'Varsayılan'],
                            ['encrypt', 'Şifrele'],
                            ['compress', 'Sıkıştır'],
                          ] as const).map(([field, label]) => (
                            <td key={field} data-label={label}>
                              <input
                                type="checkbox"
                                aria-label={`${resource.name} — ${label}`}
                                checked={resource[field]}
                                disabled={busyKey === `resource-${resource.id}`}
                                onChange={(event) => handleResourcePatch(resource, { [field]: event.target.checked })}
                              />
                            </td>
                          ))}
                          <td data-label="Öncelik">
                            <input
                              className="yedekleme-number-input"
                              type="number"
                              aria-label={`${resource.name} — Öncelik`}
                              value={resource.priority}
                              disabled={busyKey === `resource-${resource.id}`}
                              onChange={(event) => handleResourcePatch(resource, { priority: Number(event.target.value) })}
                            />
                          </td>
                          <td data-label="Geri yüklenir">
                            <input
                              type="checkbox"
                              aria-label={`${resource.name} — Geri yüklenir`}
                              checked={resource.is_restorable}
                              disabled={busyKey === `resource-${resource.id}`}
                              onChange={(event) => handleResourcePatch(resource, { is_restorable: event.target.checked })}
                            />
                          </td>
                          <td className="is-actions" data-label="İşlem">
                            <button
                              type="button"
                              className="yedekleme-link-btn yedekleme-link-btn--danger"
                              onClick={() => handleDeactivateResource(resource)}
                              disabled={!resource.is_active || busyKey === `resource-${resource.id}`}
                            >
                              Pasifleştir
                            </button>
                          </td>
                        </tr>
                      ))}
                      {resources.length === 0 && <TableEmpty colSpan={10} text="Kaynak bulunamadı." />}
                    </tbody>
                  </table>
                </div>
              </Panel>

              <Panel title="Manuel Kaynak Ekle" description="Silme yoktur; gerekirse kaynak pasifleştirilir">
                <div className="yedekleme-form-grid yedekleme-form-grid--wide">
                  <label className="yedekleme-field">
                    <span>Kod</span>
                    <input
                      aria-invalid={Boolean(formErrors.resource_code)}
                      value={manualResource.code}
                      onChange={(event) => {
                        setManualResource((form) => ({ ...form, code: event.target.value }));
                        if (formErrors.resource_code) setFormErrors((prev) => ({ ...prev, resource_code: '' }));
                      }}
                      placeholder="manual_resource"
                    />
                    {formErrors.resource_code && <span className="yedekleme-field-error">{formErrors.resource_code}</span>}
                  </label>
                  <label className="yedekleme-field">
                    <span>Ad</span>
                    <input
                      aria-invalid={Boolean(formErrors.resource_name)}
                      value={manualResource.name}
                      onChange={(event) => {
                        setManualResource((form) => ({ ...form, name: event.target.value }));
                        if (formErrors.resource_name) setFormErrors((prev) => ({ ...prev, resource_name: '' }));
                      }}
                    />
                    {formErrors.resource_name && <span className="yedekleme-field-error">{formErrors.resource_name}</span>}
                  </label>
                  <div className="yedekleme-field">
                    <span>Tür</span>
                    <PortalSelect
                      ariaLabel="Yeni kaynak türü"
                      value={manualResource.resource_type}
                      onChange={(value) => setManualResource((form) => ({ ...form, resource_type: value }))}
                      options={resourceCreateTypeOptions}
                    />
                  </div>
                  <label className="yedekleme-field">
                    <span>Öncelik</span>
                    <input type="number" value={manualResource.priority} onChange={(event) => setManualResource((form) => ({ ...form, priority: Number(event.target.value) }))} />
                  </label>
                  <label className="yedekleme-field yedekleme-field--full">
                    <span>Açıklama</span>
                    <textarea value={manualResource.description} onChange={(event) => setManualResource((form) => ({ ...form, description: event.target.value }))} rows={3} />
                  </label>
                  <label className="yedekleme-check"><input type="checkbox" checked={manualResource.encrypt} onChange={(event) => setManualResource((form) => ({ ...form, encrypt: event.target.checked }))} /> Şifrele</label>
                  <label className="yedekleme-check"><input type="checkbox" checked={manualResource.compress} onChange={(event) => setManualResource((form) => ({ ...form, compress: event.target.checked }))} /> Sıkıştır</label>
                  <label className="yedekleme-check"><input type="checkbox" checked={manualResource.is_restorable} onChange={(event) => setManualResource((form) => ({ ...form, is_restorable: event.target.checked }))} /> Geri yüklenebilir</label>
                </div>
                <button type="button" className="yedekleme-btn yedekleme-btn--primary" onClick={handleCreateResource} disabled={busyKey === 'create-resource'}>
                  {busyKey === 'create-resource' ? 'Ekleniyor…' : 'Kaynak Ekle'}
                </button>
              </Panel>
            </section>
          )}

          {activeTab === 'history' && (
            <section className="yedekleme-section">
              <Panel title="Yedek Geçmişi" description={`${artifactCount} kayıt · arşivleri arayın, doğrulayın, indirin veya geri yüklemeye hazırlayın`}>
                <div className="yedekleme-toolbar">
                  <div className="yedekleme-search-wrap">
                    <Search size={15} aria-hidden="true" />
                    <input
                      className="yedekleme-input"
                      aria-label="Yedek ara"
                      value={historyQuery}
                      onChange={(event) => {
                        setHistoryQuery(event.target.value);
                        setHistoryPage(1);
                      }}
                      placeholder="Dosya veya doğrulama kodu ara…"
                    />
                  </div>
                  <PortalSelect
                    ariaLabel="Yedek durum filtresi"
                    size="sm"
                    value={historyStatus}
                    onChange={(value) => {
                      setHistoryStatus(value);
                      setHistoryPage(1);
                    }}
                    options={historyStatusOptions}
                  />
                  <PortalSelect
                    ariaLabel="Yedek tür filtresi"
                    size="sm"
                    value={historyKind}
                    onChange={(value) => {
                      setHistoryKind(value);
                      setHistoryPage(1);
                    }}
                    options={historyKindOptions}
                  />
                </div>
                <div className="yedekleme-table-wrap yedekleme-table-wrap--history">
                  <table className="yedekleme-table yedekleme-rtable">
                    <thead>
                      <tr>
                        <th>Dosya</th>
                        <th>Durum</th>
                        <th>Tür</th>
                        <th>Boyut</th>
                        <th>Tarih</th>
                        <th>İşlemler</th>
                      </tr>
                    </thead>
                    <tbody>
                      {artifacts.map((artifact) => (
                        <tr key={artifact.id}>
                          <td className="is-primary" data-label="Dosya">
                            <strong>{artifact.filename}</strong>
                            <small>{artifact.checksum || '-'}</small>
                            {artifact.remote_replicated === true && (
                              <span className="yedekleme-badge yedekleme-badge--success" style={{ marginTop: 4 }}>Uzak (S3) kopyalı</span>
                            )}
                            {artifact.remote_replicated === false && (
                              <span className="yedekleme-badge yedekleme-badge--warning" style={{ marginTop: 4 }}>S3 kopya başarısız</span>
                            )}
                          </td>
                          <td className="yedekleme-nowrap" data-label="Durum"><StatusBadge status={artifact.status} /></td>
                          <td className="yedekleme-nowrap" data-label="Tür">{KIND_LABELS[artifact.kind] || artifact.kind}</td>
                          <td className="yedekleme-nowrap" data-label="Boyut">{formatBytes(artifact.size_bytes)}</td>
                          <td className="yedekleme-nowrap" data-label="Tarih">{formatDate(artifact.started_at)}</td>
                          <td className="is-actions" data-label="İşlemler">
                            <div className="yedekleme-actions">
                              <button type="button" className="yedekleme-link-btn" onClick={() => handlePreview(artifact)} disabled={artifact.status !== 'completed' || busyKey === `preview-${artifact.id}`}>Ön izleme</button>
                              <button type="button" className="yedekleme-link-btn" onClick={() => handleDownload(artifact)} disabled={artifact.status !== 'completed'}>İndir</button>
                              <button type="button" className="yedekleme-link-btn" onClick={() => handleVerify(artifact)} disabled={artifact.status !== 'completed'}>Doğrula</button>
                              <button type="button" className="yedekleme-link-btn" onClick={() => selectForRestore(artifact)} disabled={artifact.status !== 'completed'}>Geri yükle</button>
                              {(artifact.status === 'failed' || artifact.status === 'cancelled') && (
                                <button type="button" className="yedekleme-link-btn" onClick={() => handleRetryBackup(artifact)} disabled={busyKey === 'create'}>Yeniden dene</button>
                              )}
                              <button type="button" className="yedekleme-link-btn yedekleme-link-btn--danger" onClick={() => handleDeleteBackup(artifact)}>Sil</button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {artifacts.length === 0 && <TableEmpty colSpan={6} text="Yedek kaydı bulunamadı." />}
                    </tbody>
                  </table>
                </div>
                <PaginationBar page={historyPage} pageSize={HISTORY_PAGE_SIZE} total={artifactCount} onChange={setHistoryPage} />
              </Panel>

              {previewData && (
                <Panel title={`Ön İzleme: ${previewArtifact?.filename || ''}`} description="Manifest ve içerik özeti">
                  <JsonPreview data={previewData} />
                </Panel>
              )}
            </section>
          )}

          {activeTab === 'restore' && (
            <section className="yedekleme-grid yedekleme-grid--two">
              <Panel title="Geri Yükleme" description="Önce analiz ve deneme çalıştırın, sonra açık onay verin">
                <div className="yedekleme-stack">
                  <label className="yedekleme-field">
                    <span>İndirilmiş yedeği yükle (.zip / .zip.enc)</span>
                    <input
                      type="file"
                      accept=".zip,.enc,application/zip"
                      disabled={busyKey === 'upload'}
                      onChange={(event) => {
                        const file = event.target.files?.[0] || null;
                        void handleUploadBackup(file);
                        event.target.value = '';
                      }}
                    />
                    <small>Bilgisayara indirdiğiniz v2 yedeği buradan sisteme kaydedilir; ardından analiz, ön kontrol ve geri yükleme yapılır.</small>
                  </label>
                  <div className="yedekleme-field">
                    <span>Yedek seçin ({restoreCandidates.length} tamamlanmış arşiv)</span>
                    <PortalSelect
                      ariaLabel="Geri yüklenecek yedek"
                      value={restoreArtifactId ? String(restoreArtifactId) : ''}
                      onChange={(val) => {
                        setRestoreArtifactId(val ? Number(val) : '');
                        setAnalyzeData(null);
                        setDryRunData(null);
                      }}
                      options={restoreSelectOptions}
                    />
                  </div>
                  {selectedRestoreArtifact && (
                    <div className="yedekleme-inline-summary">
                      <StatusBadge status={selectedRestoreArtifact.status} />
                      <span>{formatBytes(selectedRestoreArtifact.size_bytes)}</span>
                      <span>{KIND_LABELS[selectedRestoreArtifact.kind] || selectedRestoreArtifact.kind}</span>
                    </div>
                  )}
                  <div className="yedekleme-actions">
                    <button type="button" className="yedekleme-btn" onClick={handleAnalyze} disabled={!restoreArtifactId || busyKey === 'analyze'}>
                      {busyKey === 'analyze' ? 'Analiz ediliyor…' : 'Analiz Et'}
                    </button>
                    <button type="button" className="yedekleme-btn" onClick={handleDryRun} disabled={!restoreArtifactId || busyKey === 'dry-run'}>
                      {busyKey === 'dry-run' ? 'Kontrol ediliyor…' : 'Ön Kontrol (Deneme)'}
                    </button>
                  </div>
                  <label className="yedekleme-field">
                    <span>Güvenlik onayı için büyük harfle RESTORE yazın</span>
                    <input value={restoreConfirm} onChange={(event) => setRestoreConfirm(event.target.value)} placeholder="RESTORE" autoComplete="off" />
                    <small>Yanlışlıkla geri yüklemeyi önlemek için sabit onay metnidir.</small>
                  </label>
                  {activeJob?.action === 'restore' && activeJob.status === 'running' ? (
                    <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                  ) : busyKey === 'restore' || restoreProgress > 0 ? (
                    <ProgressBar value={restoreProgress || 10} />
                  ) : null}
                  <button
                    type="button"
                    className="yedekleme-btn yedekleme-btn--danger"
                    onClick={handleRestore}
                    disabled={!restoreArtifactId || restoreConfirm !== 'RESTORE' || busyKey === 'restore'}
                  >
                    Geri Yüklemeyi Başlat
                  </button>
                </div>
              </Panel>
              <div className="yedekleme-stack">
                <Panel title="Geri Yükleme İş Durumu" description="Aşama, yüzde ve hata mesajı">
                  {activeJob?.action === 'restore' ? (
                    <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                  ) : (
                    <EmptyState text="Geri yükleme başlatıldığında ilerleme burada görünür. Günlükler sekmesinde adım adım kayıt tutulur." />
                  )}
                </Panel>
                <Panel title="Analiz Paneli" description="Yedek içeriği, şema uyumu ve risk özeti">
                  {schemaCompat && (
                    <div
                      className={cls(
                        'yedekleme-callout',
                        schemaCompat.status === 'match' && 'yedekleme-callout--success',
                        schemaCompat.status === 'mismatch' && 'yedekleme-callout--warning',
                        schemaCompat.status === 'unknown' && 'yedekleme-callout--muted',
                      )}
                      style={{ marginBottom: 12 }}
                    >
                      <strong>
                        {schemaCompat.status === 'match'
                          ? 'Şema / Migration uyumlu'
                          : schemaCompat.status === 'mismatch'
                            ? 'Şema / Migration farkı tespit edildi'
                            : 'Migration imzası yok (eski arşiv)'}
                      </strong>
                      {schemaCompat.warnings && schemaCompat.warnings.length > 0 ? (
                        schemaCompat.warnings.map((w) => <p key={w}>{w}</p>)
                      ) : schemaCompat.status === 'match' ? (
                        <p>Yedek ve mevcut sistem aynı migration seviyesinde ({schemaCompat.current_migrations?.count ?? '-'} migration).</p>
                      ) : (
                        <p>Django sürümü: yedek {schemaCompat.backup_django_version || '-'} / mevcut {schemaCompat.current_django_version || '-'}.</p>
                      )}
                    </div>
                  )}
                  {analyzeData ? <JsonPreview data={analyzeData} /> : <EmptyState text="Analiz sonucu henüz yok." />}
                </Panel>
                <Panel title="Ön Kontrol Sonucu" description="Geri yükleme öncesi deneme kontrolü (veriler değişmez)">
                  {dryRunData ? <JsonPreview data={dryRunData} /> : <EmptyState text="Ön kontrol sonucu henüz yok." />}
                </Panel>
              </div>
            </section>
          )}

          {activeTab === 'logs' && (
            <section className="yedekleme-section">
              <Panel title="Günlükler" description={`${logsCount} işlem kaydı`}>
                <div className="yedekleme-toolbar">
                  <div className="yedekleme-search-wrap">
                    <Search size={15} aria-hidden="true" />
                    <input
                      className="yedekleme-input"
                      aria-label="Günlük içinde ara"
                      value={logsQuery}
                      onChange={(event) => {
                        setLogsQuery(event.target.value);
                        setLogsPage(1);
                      }}
                      placeholder="Adım, hata, dosya veya IP ara…"
                    />
                  </div>
                  <PortalSelect
                    ariaLabel="İşlem türü filtresi"
                    size="sm"
                    value={logsAction}
                    onChange={(value) => {
                      setLogsAction(value);
                      setLogsPage(1);
                    }}
                    options={logsActionOptions}
                  />
                  <PortalSelect
                    ariaLabel="Başarı durumu filtresi"
                    size="sm"
                    value={logsSuccess}
                    onChange={(value) => {
                      setLogsSuccess(value);
                      setLogsPage(1);
                    }}
                    options={logsSuccessOptions}
                  />
                  <a className="yedekleme-btn" href={exportLogsHref} download="yedekleme-gunlukleri.csv">
                    <Download size={14} />
                    <span>CSV İndir</span>
                  </a>
                </div>
                <div className="yedekleme-table-wrap yedekleme-table-wrap--logs">
                  <table className="yedekleme-table yedekleme-rtable">
                    <thead>
                      <tr>
                        <th>Tarih</th>
                        <th>İşlem</th>
                        <th>Adım</th>
                        <th>Sonuç</th>
                        <th>Süre</th>
                        <th>IP</th>
                        <th>Hata</th>
                      </tr>
                    </thead>
                    <tbody>
                      {logs.map((log) => (
                        <tr key={log.id}>
                          <td className="yedekleme-nowrap" data-label="Tarih">{formatDate(log.created_at)}</td>
                          <td className="is-primary yedekleme-nowrap" data-label="İşlem"><strong>{ACTION_LABELS[log.action] || log.action}</strong></td>
                          <td data-label="Adım">{log.step || '-'}</td>
                          <td className="yedekleme-nowrap" data-label="Sonuç">
                            <span className={cls('yedekleme-badge', log.success ? 'yedekleme-badge--success' : 'yedekleme-badge--danger')}>
                              {log.success ? 'Başarılı' : 'Hatalı'}
                            </span>
                          </td>
                          <td className="yedekleme-nowrap" data-label="Süre">{log.duration_ms != null ? `${log.duration_ms} ms` : '-'}</td>
                          <td className="yedekleme-nowrap" data-label="IP">{log.ip_address || '-'}</td>
                          <td className="is-block yedekleme-table-description" data-label="Hata">{log.error_message || '-'}</td>
                        </tr>
                      ))}
                      {logs.length === 0 && <TableEmpty colSpan={7} text="Günlük kaydı bulunamadı." />}
                    </tbody>
                  </table>
                </div>
                <PaginationBar page={logsPage} pageSize={LOG_PAGE_SIZE} total={logsCount} onChange={setLogsPage} />
              </Panel>
            </section>
          )}

          {activeTab === 'settings' && (
            <section className="yedekleme-grid yedekleme-grid--two">
              <Panel title="Ayarlar" description="Varsayılan şifreleme, sıkıştırma ve e-posta bildirimleri">
                {settings ? (
                  <div className="yedekleme-stack">
                    <label className="yedekleme-check"><input type="checkbox" checked={settings.encryption_enabled} onChange={(event) => setSettings({ ...settings, encryption_enabled: event.target.checked })} /> Şifreleme özelliği aktif</label>
                    <label className="yedekleme-check"><input type="checkbox" checked={settings.encryption_enabled && settings.default_encrypt} disabled={!settings.encryption_enabled || !settings.encryption_key_available} onChange={(event) => setSettings({ ...settings, default_encrypt: event.target.checked })} /> Varsayılan olarak şifrele (manuel ve otomatik yedek)</label>
                    <label className="yedekleme-check"><input type="checkbox" checked={settings.default_compress} onChange={(event) => setSettings({ ...settings, default_compress: event.target.checked })} /> Varsayılan olarak sıkıştır</label>
                    {!settings.encryption_enabled && (
                      <p className="yedekleme-help">Şifreleme kapalıyken otomatik yedeğin şifreleme seçeneği de kapatılır.</p>
                    )}
                    <label className="yedekleme-check"><input type="checkbox" checked={settings.notify_enabled} onChange={(event) => setSettings({ ...settings, notify_enabled: event.target.checked })} /> E-posta bildirimleri aktif</label>
                    <label className="yedekleme-check"><input type="checkbox" checked={settings.notify_on_success} disabled={!settings.notify_enabled} onChange={(event) => setSettings({ ...settings, notify_on_success: event.target.checked })} /> Başarılı yedek/geri yüklemede bildir</label>
                    <label className="yedekleme-check"><input type="checkbox" checked={settings.notify_on_failure} disabled={!settings.notify_enabled} onChange={(event) => setSettings({ ...settings, notify_on_failure: event.target.checked })} /> Hatada bildir</label>
                    <label className="yedekleme-field">
                      <span>Bildirim e-postaları (virgülle ayır)</span>
                      <input
                        type="text"
                        aria-invalid={Boolean(formErrors.notify_emails)}
                        value={settings.notify_emails}
                        disabled={!settings.notify_enabled}
                        onChange={(event) => {
                          setSettings({ ...settings, notify_emails: event.target.value });
                          if (formErrors.notify_emails) setFormErrors((prev) => ({ ...prev, notify_emails: '' }));
                        }}
                        placeholder="admin@ornek.com, bt@ornek.com"
                      />
                      {formErrors.notify_emails && <span className="yedekleme-field-error">{formErrors.notify_emails}</span>}
                    </label>
                    {settings.notify_enabled && settings.email_configured === false && (
                      <div className="yedekleme-callout yedekleme-callout--danger">
                        SMTP yapılandırılmadı. Sunucuda <code>/etc/lms/env</code> içine EMAIL_HOST, EMAIL_HOST_USER ve EMAIL_HOST_PASSWORD ekleyin; ardından backend servisini yeniden başlatın.
                      </div>
                    )}
                    {settings.notify_enabled && settings.email_configured && (
                      <div className="yedekleme-callout yedekleme-callout--muted">
                        Gönderen: {settings.default_from_email || '-'}
                      </div>
                    )}
                    <label className="yedekleme-field">
                      <span>Notlar</span>
                      <textarea value={settings.notes} onChange={(event) => setSettings({ ...settings, notes: event.target.value })} rows={5} />
                    </label>
                    <div className="yedekleme-actions">
                      <button type="button" className="yedekleme-btn yedekleme-btn--primary" onClick={handleSaveSettings} disabled={busyKey === 'settings'}>
                        {busyKey === 'settings' ? 'Kaydediliyor…' : 'Ayarları Kaydet'}
                      </button>
                      <button type="button" className="yedekleme-btn" onClick={handleTestNotificationEmail} disabled={!settings.notify_enabled || busyKey === 'settings-test-email'}>
                        {busyKey === 'settings-test-email' ? 'Gönderiliyor…' : 'Test maili gönder'}
                      </button>
                    </div>
                  </div>
                ) : (
                  <EmptyState text="Ayarlar yüklenemedi." />
                )}
              </Panel>
              <Panel title="Format ve Anahtar" description="Sistem bilgileri">
                <div className="yedekleme-stack">
                  <KeyValue label="Yerel depo" value={settings?.local_root || '-'} />
                  <KeyValue label="Format sürümü" value={settings?.format_version || '2.0'} />
                  <KeyValue label="Anahtar durumu" value={settings?.encryption_key_available ? 'Hazır' : 'Eksik'} />
                  <KeyValue label="Anahtar İzi" value={settings?.key_fingerprint || '-'} mono />
                  <div className="yedekleme-callout">
                    Legacy yedek formatı desteklenmez. Bu panel yalnızca format v2.0 arşivlerini yönetir.
                  </div>
                </div>
              </Panel>
            </section>
          )}
        </>
      )}

      {confirmState && (
        <ConfirmDialog
          title={confirmState.title}
          message={confirmState.message}
          confirmLabel={confirmState.confirmLabel}
          danger={confirmState.danger}
          onClose={closeConfirm}
        />
      )}
    </div>
  );
}
