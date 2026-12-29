'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  Activity,
  Archive,
  CalendarClock,
  CheckCircle2,
  ChevronUp,
  Clock,
  Database,
  Download,
  FileArchive,
  FolderArchive,
  HardDrive,
  History,
  Info,
  Layers,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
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
  CopyChip,
  EmptyState,
  FREQUENCY_LABELS,
  InlineSwitch,
  JobProgress,
  JsonPreview,
  KeyValue,
  KIND_LABELS,
  PaginationBar,
  Panel,
  ProgressBar,
  STATUS_LABELS,
  StatusBadge,
  TableEmpty,
  ToggleRow,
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

type TabDef = {
  key: TabKey;
  label: string;
  shortLabel: string;
  icon: LucideIcon;
  group: 'vault' | 'archive' | 'system';
};

const TABS: TabDef[] = [
  { key: 'dashboard', label: 'Genel Durum', shortLabel: 'Özet', icon: ShieldCheck, group: 'vault' },
  { key: 'manual', label: 'Manuel Yedek', shortLabel: 'Manuel', icon: Plus, group: 'vault' },
  { key: 'schedule', label: 'Otomatik Yedek', shortLabel: 'Otomatik', icon: CalendarClock, group: 'vault' },
  { key: 'history', label: 'Yedek Geçmişi', shortLabel: 'Geçmiş', icon: History, group: 'archive' },
  { key: 'restore', label: 'Geri Yükleme', shortLabel: 'Kurtar', icon: RotateCcw, group: 'archive' },
  { key: 'resources', label: 'Kaynaklar', shortLabel: 'Kaynaklar', icon: Layers, group: 'system' },
  { key: 'logs', label: 'Günlükler', shortLabel: 'Günlükler', icon: ScrollText, group: 'system' },
  { key: 'settings', label: 'Ayarlar', shortLabel: 'Ayarlar', icon: Settings, group: 'system' },
];

const NAV_GROUPS: Array<{ id: TabDef['group']; label: string }> = [
  { id: 'vault', label: 'Kasa' },
  { id: 'archive', label: 'Arşiv ve Kurtarma' },
  { id: 'system', label: 'Sistem' },
];

const BACKUP_TYPE_CARDS: Array<{
  key: string;
  title: string;
  description: string;
  icon: LucideIcon;
}> = [
  { key: 'full', title: 'Tam yedek', description: 'Veritabanı, medya ve ayarlar', icon: Archive },
  { key: 'database', title: 'Veritabanı', description: 'Yalnızca PostgreSQL verisi', icon: Database },
  { key: 'files', title: 'Dosyalar', description: 'Medya ve yüklenen ekler', icon: FolderArchive },
  { key: 'settings', title: 'Ayarlar', description: 'Sistem yapılandırmaları', icon: SlidersHorizontal },
  { key: 'selected', title: 'Seçili kaynaklar', description: 'Özel kapsam belirle', icon: Layers },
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
  if (seconds == null) return 'sinyal yok';
  if (seconds < 90) return 'az önce';
  if (seconds < 3600) return `${Math.round(seconds / 60)} dk önce`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)} sa önce`;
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
  const [manualPickerQuery, setManualPickerQuery] = useState('');
  const [manualResource, setManualResource] = useState(emptyManualResource);
  const [showAddResource, setShowAddResource] = useState(false);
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
  const mobileTabRefs = useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});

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

  // Scroll active mobile pill smoothly into view
  useEffect(() => {
    const el = mobileTabRefs.current[activeTab];
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }, [activeTab]);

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
      resource_codes: manualForm.resource_codes.length > 0 ? manualForm.resource_codes : undefined,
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
      setShowAddResource(false);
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

  // Computed helpers
  const diskInfo = dashboard?.disk ?? null;
  const diskUsedPct = useMemo(() => {
    if (!diskInfo || !diskInfo.total_bytes) return 0;
    return Math.min(100, Math.round((diskInfo.used_bytes / diskInfo.total_bytes) * 100));
  }, [diskInfo]);
  const diskTone: 'ok' | 'warn' | 'bad' = diskUsedPct >= 88 ? 'bad' : diskUsedPct >= 75 ? 'warn' : 'ok';

  const activeJobsCount = dashboard?.active_jobs?.length ?? 0;
  const schedulerEnabled = Boolean(dashboard?.automation?.enabled);
  const schedulerOk = Boolean(dashboard?.automation?.scheduler_ok && !dashboard?.automation?.overdue);

  const selectedRestoreArtifact = useMemo(
    () => restoreCandidates.find((a) => a.id === restoreArtifactId) || artifacts.find((a) => a.id === restoreArtifactId),
    [artifacts, restoreArtifactId, restoreCandidates],
  );
  const schemaCompat = (analyzeData?.schema_compatibility || null) as SchemaCompat | null;

  const activeResources = useMemo(() => resources.filter((r) => r.is_active), [resources]);
  const filteredManualResources = useMemo(() => {
    const q = manualPickerQuery.trim().toLocaleLowerCase('tr-TR');
    if (!q) return activeResources;
    return activeResources.filter(
      (r) =>
        r.name.toLocaleLowerCase('tr-TR').includes(q) ||
        r.code.toLocaleLowerCase('tr-TR').includes(q) ||
        r.resource_type.toLocaleLowerCase('tr-TR').includes(q),
    );
  }, [activeResources, manualPickerQuery]);

  const toggleManualResource = (code: string) => {
    setManualForm((form) => {
      const exists = form.resource_codes.includes(code);
      return {
        ...form,
        resource_codes: exists
          ? form.resource_codes.filter((c) => c !== code)
          : [...form.resource_codes, code],
      };
    });
  };

  const tabCountBadge = (key: TabKey): number | null => {
    if (key === 'history') return dashboard?.total_backups ?? (artifactCount || null);
    if (key === 'resources') return dashboard?.resources.active ?? (activeResources.length || null);
    if (key === 'logs') return logsCount > 0 ? logsCount : null;
    if (key === 'dashboard' && activeJobsCount > 0) return activeJobsCount;
    return null;
  };

  const scheduleKindOptions = useMemo(
    () =>
      Object.entries(KIND_LABELS)
        .filter(([value]) => value !== 'selected' || schedule?.kind === 'selected')
        .map(([value, label]) => ({ value, label })),
    [schedule?.kind],
  );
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
      { value: '', label: 'Tamamlanmış bir arşiv seçin' },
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

  const exportLogsHref = useMemo(
    () => logsExportUrl({ action: logsAction, success: logsSuccess, q: logsQuery.trim() }),
    [logsAction, logsQuery, logsSuccess],
  );

  const restoreStep = !restoreArtifactId ? 1 : analyzeData || dryRunData ? 3 : 2;
  const resourceInactiveCount = useMemo(() => resources.filter((r) => !r.is_active).length, [resources]);
  const resourceDefaultCount = useMemo(() => resources.filter((r) => r.is_default).length, [resources]);

  const lastRunStatus = dashboard?.schedule.last_run_status;
  const lastRunLabel =
    lastRunStatus === 'completed'
      ? 'Son çalışma başarılı'
      : lastRunStatus === 'failed'
        ? 'Son çalışma başarısız'
        : dashboard?.schedule.last_run_at
          ? (STATUS_LABELS[lastRunStatus || ''] || lastRunStatus || 'Beklemede')
          : 'Henüz çalışma yok';

  const latestErrorOpen = Boolean(dashboard?.last_error.error_message && !dashboard?.last_error.resolved);

  return (
    <div className="bv-root">
      {/* ── Split Command Masthead ── */}
      <header className="bv-masthead">
        <div className="bv-masthead-main">
          <div className="bv-masthead-brand">
            <div className="bv-vault-mark" aria-hidden="true">
              <ShieldCheck size={22} strokeWidth={2.1} />
            </div>
            <div style={{ minWidth: 0 }}>
              <h1 className="bv-masthead-title">Yedekleme ve Kurtarma</h1>
              <p className="bv-masthead-sub">Veritabanı, medya ve yapılandırma arşivi</p>
            </div>
          </div>

          <div className="bv-masthead-actions">
            <button
              type="button"
              className="bv-vault-btn-primary"
              onClick={() => switchTab('manual')}
            >
              <Plus size={15} strokeWidth={2.4} />
              <span>Yeni Yedek</span>
            </button>
            <button
              type="button"
              className="bv-vault-btn-ghost"
              onClick={() => void handleRefresh()}
              disabled={loading || tabLoading || Boolean(busyKey)}
              aria-label="Yenile"
              title="Verileri yenile"
            >
              <RefreshCw size={15} className={cls((loading || tabLoading) && 'bv-spin')} />
            </button>
          </div>
        </div>

        <div className="bv-telemetry" aria-label="Canlı kasa durumu">
          <span className="bv-tchip">
            <span className={cls('bv-tchip-dot', dashboard?.schedule.enabled ? 'is-ok' : '')} aria-hidden="true" />
            <span>
              Otomatik: {dashboard?.schedule.enabled ? `Aktif · ${formatScheduleClock(dashboard.schedule.hour, dashboard.schedule.minute)}` : 'Kapalı'}
            </span>
          </span>

          {schedulerEnabled && (
            <span className="bv-tchip">
              <span className={cls('bv-tchip-dot', schedulerOk ? 'is-ok' : 'is-bad')} aria-hidden="true" />
              <span>Zamanlayıcı: {dashboard?.automation?.scheduler_ok ? 'Çalışıyor' : 'Sinyal yok'}</span>
            </span>
          )}

          {diskInfo && (
            <span className="bv-tchip" title={`${formatBytes(diskInfo.used_bytes)} / ${formatBytes(diskInfo.total_bytes)} dolu`}>
              <HardDrive size={12} aria-hidden="true" />
              <span>{formatBytes(diskInfo.free_bytes)} boş</span>
              <span className="bv-tchip-meter" aria-hidden="true">
                <span
                  className={cls(diskTone === 'bad' && 'is-bad', diskTone === 'warn' && 'is-warn')}
                  style={{ width: `${diskUsedPct}%` }}
                />
              </span>
            </span>
          )}

          <span className="bv-tchip">
            <Lock size={12} aria-hidden="true" />
            <span>Şifreleme: {encryptionUsable ? 'Hazır' : 'Kapalı'}</span>
          </span>

          {activeJobsCount > 0 && (
            <span className="bv-tchip">
              <span className="bv-tchip-dot is-warn" aria-hidden="true" />
              <span>{activeJobsCount} iş sürüyor</span>
            </span>
          )}
        </div>
      </header>

      {/* ── Notice Banner ── */}
      {notice && (
        <div
          className={cls('bv-notice', `bv-notice--${notice.type}`)}
          role={notice.type === 'error' ? 'alert' : 'status'}
        >
          <div className="bv-notice-body">
            {notice.type === 'success' ? (
              <CheckCircle2 size={16} aria-hidden="true" />
            ) : notice.type === 'error' ? (
              <ShieldAlert size={16} aria-hidden="true" />
            ) : (
              <Info size={16} aria-hidden="true" />
            )}
            <span>{notice.text}</span>
          </div>
          <button type="button" className="bv-notice-close" onClick={() => setNotice(null)} aria-label="Mesajı kapat">
            <X size={15} />
          </button>
        </div>
      )}

      {/* ── Workspace Console Shell ── */}
      <div className="bv-shell">
        {/* Mobile / Tablet Scrollable Pill Strip */}
        <nav className="bv-nav-mobile" role="tablist" aria-label="Yedekleme sekmeleri">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const count = tabCountBadge(tab.key);
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                ref={(el) => { mobileTabRefs.current[tab.key] = el; }}
                type="button"
                role="tab"
                aria-selected={active}
                className={cls('bv-nav-pill', active && 'is-active')}
                onClick={() => switchTab(tab.key)}
              >
                <Icon size={14} strokeWidth={2} />
                <span>{tab.shortLabel}</span>
                {count != null && <span className="bv-nav-pill-count">{count}</span>}
              </button>
            );
          })}
        </nav>

        {/* Desktop Vertical Navigation Rail */}
        <aside className="bv-rail" aria-label="Yedekleme bölümleri">
          {NAV_GROUPS.map((group) => (
            <div key={group.id} className="bv-rail-group">
              <p className="bv-rail-group-label">{group.label}</p>
              {TABS.filter((t) => t.group === group.id).map((tab) => {
                const Icon = tab.icon;
                const count = tabCountBadge(tab.key);
                const active = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={cls('bv-rail-item', active && 'is-active')}
                    onClick={() => switchTab(tab.key)}
                  >
                    <span className="bv-rail-item-left">
                      <Icon size={16} strokeWidth={2} />
                      <span>{tab.label}</span>
                    </span>
                    {count != null && <span className="bv-rail-count">{count}</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </aside>

        {/* Main Content Stage */}
        <main className="bv-stage">
          {loading || tabLoading ? (
            <div className="bv-skeleton" role="status" aria-live="polite">
              Yedekleme verileri yükleniyor…
            </div>
          ) : (
            <>
              {/* ── TAB 1: GENEL DURUM ── */}
              {activeTab === 'dashboard' && (
                <div className="bv-stack-lg">
                  {/* Balanced 4-Column Health Strip (no orphan card) */}
                  <div className="bv-kpi-row">
                    <article className="bv-stat">
                      <div className="bv-stat-top">
                        <span className="bv-stat-label">Toplam Arşiv</span>
                        <span className="bv-stat-icon" aria-hidden="true"><Archive size={16} /></span>
                      </div>
                      <div className="bv-stat-value">
                        {dashboard?.total_backups ?? 0} · {formatBytes(dashboard?.total_size_bytes ?? 0)}
                      </div>
                      <div className="bv-stat-meta">
                        <span className="bv-stat-truncate" title={dashboard?.config.local_root || 'Yerel depolama'}>
                          {dashboard?.config.local_root || 'Yerel depolama'}
                        </span>
                      </div>
                    </article>

                    <article className="bv-stat">
                      <div className="bv-stat-top">
                        <span className="bv-stat-label">Otomatik Plan</span>
                        <span className={cls('bv-stat-icon', dashboard?.schedule.enabled ? 'is-ok' : '')} aria-hidden="true">
                          <CalendarClock size={16} />
                        </span>
                      </div>
                      <div className="bv-stat-value">
                        {dashboard?.schedule.enabled
                          ? `${FREQUENCY_LABELS[dashboard.schedule.frequency] || dashboard.schedule.frequency} ${formatScheduleClock(dashboard.schedule.hour, dashboard.schedule.minute)}`
                          : 'Kapalı'}
                      </div>
                      <div className="bv-stat-meta">
                        <span className="bv-stat-truncate">{lastRunLabel}</span>
                      </div>
                    </article>

                    <article className="bv-stat">
                      <div className="bv-stat-top">
                        <span className="bv-stat-label">Zamanlayıcı</span>
                        <span
                          className={cls(
                            'bv-stat-icon',
                            !schedulerEnabled ? '' : schedulerOk ? 'is-ok' : 'is-bad',
                          )}
                          aria-hidden="true"
                        >
                          <Activity size={16} />
                        </span>
                      </div>
                      <div className="bv-stat-value">
                        {!schedulerEnabled
                          ? 'Devre dışı'
                          : dashboard?.automation?.scheduler_ok
                            ? 'Çalışıyor'
                            : 'Sinyal yok'}
                      </div>
                      <div className="bv-stat-meta">
                        <span className="bv-stat-truncate">
                          {schedulerEnabled
                            ? `Kontrol: ${formatAge(dashboard?.automation?.scheduler_age_seconds)}`
                            : `Son işlem: ${ACTION_LABELS[dashboard?.last_success.action || ''] || '-'}`}
                        </span>
                      </div>
                    </article>

                    <article className="bv-stat">
                      <div className="bv-stat-top">
                        <span className="bv-stat-label">Disk Kapasitesi</span>
                        <span
                          className={cls(
                            'bv-stat-icon',
                            diskTone === 'bad' ? 'is-bad' : diskTone === 'warn' ? 'is-warn' : 'is-ok',
                          )}
                          aria-hidden="true"
                        >
                          <HardDrive size={16} />
                        </span>
                      </div>
                      <div className="bv-stat-value">
                        {diskInfo ? `${formatBytes(diskInfo.free_bytes)} boş` : 'Ölçülmedi'}
                      </div>
                      {diskInfo ? (
                        <div className="bv-stack" style={{ gap: 5 }}>
                          <div className="bv-disk-bar" aria-label={`Disk doluluk yüzde ${diskUsedPct}`}>
                            <span
                              className={cls(diskTone === 'bad' && 'is-bad', diskTone === 'warn' && 'is-warn')}
                              style={{ width: `${diskUsedPct}%` }}
                            />
                          </div>
                          <div className="bv-stat-meta">
                            <span>{formatBytes(diskInfo.used_bytes)} / {formatBytes(diskInfo.total_bytes)}</span>
                            <span>%{diskUsedPct}</span>
                          </div>
                        </div>
                      ) : (
                        <div className="bv-stat-meta"><span>Bilgi yok</span></div>
                      )}
                    </article>
                  </div>

                  {/* Automation Warnings */}
                  {(dashboard?.automation?.warnings?.length ?? 0) > 0 && (
                    <div className="bv-callout bv-callout--danger" role="alert">
                      <strong>Otomatik yedek uyarısı</strong>
                      {dashboard!.automation!.warnings.map((warning) => (
                        <p key={warning}>{warning}</p>
                      ))}
                    </div>
                  )}

                  {/* Active Jobs */}
                  {activeJobsCount > 0 && (
                    <Panel
                      title="Devam Eden İşler"
                      description="Çalışan yedekleme veya geri yükleme ilerlemesi"
                      icon={<Activity size={17} />}
                      action={
                        <button type="button" className="bv-btn bv-btn--sm" onClick={handleCleanupStaleJobs} disabled={busyKey === 'cleanup-jobs'}>
                          Takılı işleri temizle
                        </button>
                      }
                    >
                      <div className="bv-stack">
                        {dashboard!.active_jobs!.map((job) => (
                          <JobProgress key={job.id} job={job} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${job.id}`} />
                        ))}
                      </div>
                    </Panel>
                  )}

                  {/* Asymmetric 7fr / 5fr Workspace */}
                  <div className="bv-asymmetric">
                    <div className="bv-stack-lg">
                      <Panel
                        title="Son Yedek Kasası"
                        description="En güncel tamamlanmış arşiv ve hızlı işlemler"
                        icon={<FileArchive size={17} />}
                        action={dashboard?.latest_backup && <StatusBadge status={dashboard.latest_backup.status} />}
                      >
                        {dashboard?.latest_backup ? (
                          <div className="bv-archive-hero">
                            <div className="bv-archive-file">
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <p className="bv-archive-name">{dashboard.latest_backup.filename}</p>
                                <div className="bv-archive-tags">
                                  <span className="bv-chip">
                                    {KIND_LABELS[dashboard.latest_backup.kind] || dashboard.latest_backup.kind}
                                  </span>
                                  <span className="bv-chip">{formatBytes(dashboard.latest_backup.size_bytes)}</span>
                                  <span className="bv-chip">
                                    <Clock size={12} aria-hidden="true" />
                                    {formatDate(dashboard.latest_backup.started_at)}
                                  </span>
                                  <span className="bv-chip">
                                    <Lock size={12} aria-hidden="true" />
                                    {dashboard.latest_backup.encrypted ? 'Şifreli' : 'Şifresiz'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {dashboard.latest_backup.checksum && (
                              <CopyChip label="SHA-256" value={dashboard.latest_backup.checksum} />
                            )}

                            <div className="bv-actions">
                              <button
                                type="button"
                                className="bv-btn bv-btn--primary"
                                onClick={() => handleDownload(dashboard.latest_backup!)}
                                disabled={busyKey === `download-${dashboard.latest_backup.id}`}
                              >
                                <Download size={14} />
                                <span>{busyKey === `download-${dashboard.latest_backup.id}` ? 'İndiriliyor…' : 'İndir'}</span>
                              </button>
                              <button
                                type="button"
                                className="bv-btn"
                                onClick={() => handleVerify(dashboard.latest_backup!)}
                                disabled={busyKey === `verify-${dashboard.latest_backup.id}`}
                              >
                                <ShieldCheck size={14} />
                                <span>{busyKey === `verify-${dashboard.latest_backup.id}` ? 'Doğrulanıyor…' : 'Doğrula'}</span>
                              </button>
                              <button
                                type="button"
                                className="bv-btn"
                                onClick={() => selectForRestore(dashboard.latest_backup!)}
                              >
                                <RotateCcw size={14} />
                                <span>Geri Yükle</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <EmptyState text="Henüz tamamlanmış yedek yok. İlk yedeği Manuel Yedek bölümünden oluşturabilirsiniz." />
                        )}
                      </Panel>

                      {/* Slim Diagnostic Strip (Son Hata) */}
                      <div className={cls('bv-diag-strip', latestErrorOpen ? 'is-bad' : !dashboard?.last_error.error_message && 'is-ok')}>
                        <div className="bv-diag-copy">
                          <p className="bv-diag-title">
                            {dashboard?.last_error.error_message
                              ? dashboard.last_error.resolved
                                ? 'Son hata (giderildi)'
                                : 'Açık hata kaydı'
                              : 'Hata kaydı yok'}
                          </p>
                          <p className="bv-diag-msg">
                            {dashboard?.last_error.error_message || 'Tüm yedekleme işlemleri sorunsuz tamamlandı.'}
                          </p>
                          {dashboard?.last_error.created_at && (
                            <p className="bv-diag-msg" style={{ opacity: 0.8 }}>
                              {formatDate(dashboard.last_error.created_at)}
                              {dashboard.last_error.resolved ? ' · sonrasında başarılı işlem var' : ''}
                            </p>
                          )}
                        </div>
                        <span
                          className={cls(
                            'bv-badge',
                            latestErrorOpen
                              ? 'bv-badge--danger'
                              : dashboard?.last_error.error_message
                                ? 'bv-badge--neutral'
                                : 'bv-badge--success',
                          )}
                        >
                          <span className="bv-badge-dot" aria-hidden="true" />
                          {latestErrorOpen ? 'Açık' : dashboard?.last_error.error_message ? 'Giderildi' : 'Temiz'}
                        </span>
                      </div>
                    </div>

                    {/* Right Column: System Ledger */}
                    <Panel title="Kasa Özellikleri" description="Kaynak, şifreleme ve saklama özeti" icon={<Database size={17} />}>
                      <div className="bv-stack">
                        <div className="bv-kv-list">
                          <KeyValue
                            label="Son başarılı işlem"
                            value={ACTION_LABELS[dashboard?.last_success.action || ''] || dashboard?.last_success.action || '-'}
                          />
                          <KeyValue label="İşlem tarihi" value={formatDate(dashboard?.last_success.created_at)} />
                          <KeyValue label="Aktif kaynak" value={`${dashboard?.resources.active ?? 0} / ${dashboard?.resources.total ?? 0}`} />
                          <KeyValue label="Format sürümü" value={dashboard?.config.format_version || '2.0'} />
                          <KeyValue label="Şifreleme anahtarı" value={dashboard?.config.encryption_key_available ? 'Hazır' : 'Eksik'} />
                          <KeyValue
                            label="Uzak depo (S3)"
                            value={
                              dashboard?.remote?.enabled
                                ? `Etkin${dashboard.remote.bucket ? ` (${dashboard.remote.bucket})` : ''}`
                                : 'Kapalı (yalnız yerel)'
                            }
                          />
                          <KeyValue
                            label="En az korunan"
                            value={dashboard?.retention?.min_keep ? `${dashboard.retention.min_keep} veritabanı yedeği` : 'Kapalı'}
                          />
                        </div>

                        {dashboard?.config.key_fingerprint && (
                          <CopyChip label="Anahtar izi" value={dashboard.config.key_fingerprint} />
                        )}

                        <div className="bv-actions" style={{ marginTop: 4 }}>
                          <button type="button" className="bv-btn bv-btn--primary" onClick={() => switchTab('manual')}>
                            <Plus size={14} />
                            <span>Manuel Yedek</span>
                          </button>
                          <button type="button" className="bv-btn" onClick={handlePurge} disabled={busyKey === 'purge'}>
                            {busyKey === 'purge' ? 'Uygulanıyor…' : 'Saklama Uygula'}
                          </button>
                        </div>
                      </div>
                    </Panel>
                  </div>
                </div>
              )}

              {/* ── TAB 2: MANUEL YEDEK ── */}
              {activeTab === 'manual' && (
                <div className="bv-asymmetric">
                  <Panel
                    title="Yeni Manuel Yedek"
                    description="Yedek kapsamını seçin, gerekirse belirli kaynaklarla daraltın"
                    icon={<Plus size={17} />}
                  >
                    <div className="bv-stack-lg">
                      <div className="bv-field">
                        <span className="bv-field-label">Yedek türü</span>
                        <div className="bv-type-grid" role="radiogroup" aria-label="Yedek türü">
                          {BACKUP_TYPE_CARDS.map((card) => {
                            const Icon = card.icon;
                            const selected = manualForm.kind === card.key;
                            return (
                              <button
                                key={card.key}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                className={cls('bv-type-card', selected && 'is-selected')}
                                onClick={() => setManualForm((form) => ({ ...form, kind: card.key }))}
                              >
                                <span className="bv-type-card-icon" aria-hidden="true">
                                  <Icon size={16} />
                                </span>
                                <span style={{ minWidth: 0 }}>
                                  <strong>{card.title}</strong>
                                  <small>{card.description}</small>
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="bv-form-grid">
                        <ToggleRow
                          label="Şifrele (AES-256)"
                          description={
                            !dashboard?.config.encryption_key_available
                              ? 'BACKUP_ENCRYPTION_KEY eksik'
                              : settings?.encryption_enabled === false
                                ? 'Ayarlarda kapalı'
                                : 'Arşiv şifrelenerek saklanır'
                          }
                          checked={manualForm.encrypt && encryptionUsable}
                          disabled={!encryptionUsable}
                          onChange={(checked) => setManualForm((form) => ({ ...form, encrypt: checked }))}
                        />
                        <ToggleRow
                          label="Sıkıştır (ZIP)"
                          description="Disk alanından tasarruf sağlar"
                          checked={manualForm.compress}
                          onChange={(checked) => setManualForm((form) => ({ ...form, compress: checked }))}
                        />
                      </div>

                      <div className="bv-field">
                        <div className="bv-title-row">
                          <span className="bv-field-label">
                            Kaynak seçimi ({manualForm.resource_codes.length} seçili)
                          </span>
                          <div className="bv-actions">
                            <button
                              type="button"
                              className="bv-link-btn"
                              onClick={() =>
                                setManualForm((form) => ({
                                  ...form,
                                  resource_codes: activeResources.map((r) => r.code),
                                }))
                              }
                            >
                              Tümünü seç
                            </button>
                            {manualForm.resource_codes.length > 0 && (
                              <button
                                type="button"
                                className="bv-link-btn bv-link-btn--danger"
                                onClick={() => setManualForm((form) => ({ ...form, resource_codes: [] }))}
                              >
                                Temizle
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="bv-picker-box">
                          <div className="bv-picker-head">
                            <div className="bv-search" style={{ flex: '1 1 180px' }}>
                              <Search size={14} aria-hidden="true" />
                              <input
                                className="bv-input"
                                style={{ height: 34 }}
                                value={manualPickerQuery}
                                onChange={(e) => setManualPickerQuery(e.target.value)}
                                placeholder="Kaynak ara…"
                                aria-label="Kaynak listesinde ara"
                              />
                            </div>
                          </div>
                          <div className="bv-picker-list">
                            {filteredManualResources.map((resource) => {
                              const checked = manualForm.resource_codes.includes(resource.code);
                              return (
                                <label
                                  key={resource.code}
                                  className={cls('bv-picker-item', checked && 'is-checked')}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleManualResource(resource.code)}
                                  />
                                  <span className="bv-picker-item-copy">
                                    <strong>{resource.name}</strong>
                                    <small>{resource.code}</small>
                                  </span>
                                </label>
                              );
                            })}
                            {filteredManualResources.length === 0 && (
                              <div className="bv-field-help" style={{ gridColumn: '1 / -1', padding: 12, textAlign: 'center' }}>
                                Eşleşen aktif kaynak yok.
                              </div>
                            )}
                          </div>
                        </div>
                        <p className="bv-field-help">
                          “Seçili kaynaklar” türünde en az bir seçim zorunludur; diğer türlerde boş bırakırsanız tüm varsayılan kaynaklar yedeklenir.
                        </p>
                      </div>

                      <div className="bv-actions">
                        <button
                          className="bv-btn bv-btn--primary"
                          type="button"
                          onClick={handleCreateBackup}
                          disabled={busyKey === 'create' || (manualForm.kind === 'selected' && manualForm.resource_codes.length === 0)}
                        >
                          <Archive size={15} />
                          <span>{busyKey === 'create' ? 'Başlatılıyor…' : 'Yedek Oluştur'}</span>
                        </button>
                      </div>
                    </div>
                  </Panel>

                  <Panel title="Canlı İş Durumu" description="Büyük yedekler arka planda tamamlanır" icon={<Activity size={17} />}>
                    {activeJob ? (
                      <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                    ) : (
                      <EmptyState text="Şu anda çalışan yedekleme işi yok. Başlattığınızda canlı ilerleme yüzdesi ve aşaması burada görünür." />
                    )}
                  </Panel>
                </div>
              )}

              {/* ── TAB 3: OTOMATİK YEDEKLEME ── */}
              {activeTab === 'schedule' && (
                <div className="bv-stack-lg">
                  <div className={cls('bv-schedule-banner', schedule?.enabled && schedule.frequency !== 'off' && 'is-on')}>
                    <div className="bv-schedule-banner-copy">
                      <strong>
                        {schedule?.enabled && schedule.frequency !== 'off'
                          ? `Plan aktif · ${FREQUENCY_LABELS[schedule.frequency] || schedule.frequency} ${formatScheduleTime(schedule.hour, schedule.minute)}`
                          : 'Otomatik yedekleme kapalı'}
                      </strong>
                      <small>
                        Sonraki çalışma: {formatDate(dashboard?.automation?.next_run_at)} · Kontrol: {formatAge(dashboard?.automation?.scheduler_age_seconds)}
                      </small>
                    </div>
                    <div className="bv-actions">
                      <button type="button" className="bv-btn" onClick={handleRunScheduleNow} disabled={busyKey === 'schedule-run'}>
                        {busyKey === 'schedule-run' ? 'Başlatılıyor…' : 'Şimdi Çalıştır'}
                      </button>
                      {schedule && schedule.frequency !== 'off' && schedule.enabled && (
                        <button type="button" className="bv-btn bv-btn--danger" onClick={handleStopSchedule} disabled={busyKey === 'schedule-stop'}>
                          {busyKey === 'schedule-stop' ? 'Durduruluyor…' : 'Durdur'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="bv-asymmetric">
                    <Panel title="Zamanlama Ayarları" description="Plan sıklığı, saat ve saklama sınırları" icon={<CalendarClock size={17} />}>
                      {schedule ? (
                        <div className="bv-stack-lg">
                          <div className="bv-field">
                            <span className="bv-field-label">Çalışma sıklığı</span>
                            <div className="bv-seg" role="radiogroup" aria-label="Sıklık">
                              {Object.entries(FREQUENCY_LABELS).map(([value, label]) => (
                                <button
                                  key={value}
                                  type="button"
                                  role="radio"
                                  aria-checked={schedule.frequency === value}
                                  className={cls('bv-seg-btn', schedule.frequency === value && 'is-active')}
                                  onClick={() =>
                                    setSchedule((current) =>
                                      current ? { ...current, frequency: value, enabled: value !== 'off' } : current,
                                    )
                                  }
                                >
                                  {label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div className="bv-form-grid">
                            <div className="bv-field">
                              <span className="bv-field-label">Yedek türü</span>
                              <PortalSelect
                                ariaLabel="Zamanlanmış yedek türü"
                                value={schedule.kind}
                                onChange={(value) => setSchedule({ ...schedule, kind: value })}
                                options={scheduleKindOptions}
                              />
                            </div>
                            <label className="bv-field">
                              <span className="bv-field-label">Çalışma saati (24s)</span>
                              <input
                                className="bv-input"
                                type="time"
                                step={60}
                                value={formatScheduleClock(schedule.hour, schedule.minute)}
                                onChange={(event) => {
                                  const parsed = parseTimeInputValue(event.target.value);
                                  if (!parsed) return;
                                  setSchedule({ ...schedule, hour: parsed.hour, minute: parsed.minute });
                                }}
                              />
                              <small className="bv-field-help">Europe/Istanbul · {formatScheduleTime(schedule.hour, schedule.minute)}</small>
                            </label>
                            <label className="bv-field">
                              <span className="bv-field-label">En fazla arşiv</span>
                              <input
                                className="bv-input"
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
                              {formErrors.max_artifacts && <span className="bv-field-error">{formErrors.max_artifacts}</span>}
                            </label>
                          </div>

                          <div className="bv-stack">
                            <ToggleRow
                              label={
                                schedule.max_age_days
                                  ? `${schedule.max_age_days} gün içindeki fazla kopyaları otomatik sil`
                                  : 'Eski arşivleri otomatik sil'
                              }
                              description="Sayı sınırı aşıldığında en eski arşivler temizlenir"
                              checked={schedule.auto_delete_old}
                              onChange={(checked) => setSchedule({ ...schedule, auto_delete_old: checked })}
                            />
                            <ToggleRow
                              label="Otomatik yedekleri şifrele"
                              description={!encryptionUsable ? 'Anahtar eksik veya ayarlarda kapalı' : 'AES-256 şifreleme uygular'}
                              checked={schedule.encrypt && encryptionUsable}
                              disabled={!encryptionUsable}
                              onChange={(checked) => setSchedule({ ...schedule, encrypt: checked })}
                            />
                          </div>

                          <div className="bv-actions">
                            <button type="button" className="bv-btn bv-btn--primary" onClick={handleSaveSchedule} disabled={busyKey === 'schedule'}>
                              {busyKey === 'schedule' ? 'Kaydediliyor…' : 'Zamanlamayı Kaydet'}
                            </button>
                          </div>

                          <div className="bv-callout bv-callout--info">
                            {schedule.max_age_days
                              ? `${schedule.max_age_days} günden eski günlük yedekler her gece 04:00’te ve her başarılı otomatik yedekten sonra silinir.${dashboard?.retention?.min_keep ? ` En yeni ${dashboard.retention.min_keep} başarılı veritabanı yedeği her durumda korunur.` : ''} Haftalık medya yedeği son 2 kopya / 21 gün tutulur. Aynı turda ${schedule.chat_attachment_days || 30} günden eski sohbet eki dosyaları temizlenir (metin kalır).`
                              : 'Yaş sınırı kapalı; yedekler yalnızca sayı sınırına göre silinir.'}
                          </div>
                        </div>
                      ) : (
                        <EmptyState text="Zamanlama bilgisi yüklenemedi." />
                      )}
                    </Panel>

                    <div className="bv-stack-lg">
                      <Panel title="Son Çalışma" description="Otomatik veya manuel tetikleme sonucu" icon={<Activity size={17} />}>
                        <div className="bv-stack">
                          <div
                            className={cls(
                              'bv-callout',
                              schedule?.last_run_status === 'completed' && 'bv-callout--success',
                              schedule?.last_run_status === 'failed' && 'bv-callout--danger',
                            )}
                          >
                            <strong>{lastRunLabel}</strong>
                            {schedule?.last_run_at ? (
                              <>
                                <p>{formatDate(schedule.last_run_at)}</p>
                                <p>{schedule.last_run_message || '-'}</p>
                                {schedule.last_run_artifact && (
                                  <p className="bv-mono" style={{ fontSize: 11.5 }}>
                                    {schedule.last_run_artifact.filename} ({formatBytes(schedule.last_run_artifact.size_bytes || 0)})
                                  </p>
                                )}
                              </>
                            ) : (
                              <p>Henüz otomatik veya “Şimdi Çalıştır” ile bir çalışma yok.</p>
                            )}
                          </div>

                          {activeJob && (
                            <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                          )}

                          {(dashboard?.automation?.warnings?.length ?? 0) > 0 && (
                            <div className="bv-callout bv-callout--danger">
                              {dashboard!.automation!.warnings.map((warning) => (
                                <p key={warning}>{warning}</p>
                              ))}
                            </div>
                          )}
                        </div>
                      </Panel>

                      <Panel title="Zamanlayıcı Komutları" description="Cron 5 dakikada bir kontrol eder" icon={<ScrollText size={17} />}>
                        <div className="bv-stack">
                          <span className="bv-field-label">Sunucu (systemd)</span>
                          <CopyChip value="sudo ./backend/scripts/install-backup-cron.sh" />
                          <span className="bv-field-label" style={{ marginTop: 4 }}>Docker geliştirme</span>
                          <CopyChip value="docker compose -f docker-compose.dev.yml --profile backup up -d backup-scheduler" />
                        </div>
                      </Panel>
                    </div>
                  </div>
                </div>
              )}

              {/* ── TAB 4: KAYNAKLAR ── */}
              {activeTab === 'resources' && (
                <div className="bv-stack-lg">
                  <Panel
                    title="Yedekleme Kaynakları"
                    description={`${activeResources.length} aktif · ${resourceInactiveCount} pasif · ${resourceDefaultCount} varsayılan`}
                    icon={<Layers size={17} />}
                    action={
                      <div className="bv-actions">
                        <button
                          type="button"
                          className="bv-btn bv-btn--sm"
                          onClick={() => setShowAddResource((v) => !v)}
                        >
                          {showAddResource ? <ChevronUp size={14} /> : <Plus size={14} />}
                          <span>{showAddResource ? 'Formu Gizle' : 'Kaynak Ekle'}</span>
                        </button>
                        <button
                          type="button"
                          className="bv-btn bv-btn--primary bv-btn--sm"
                          onClick={handleSyncResources}
                          disabled={busyKey === 'sync-resources'}
                        >
                          <RefreshCw size={13} className={cls(busyKey === 'sync-resources' && 'bv-spin')} />
                          <span>{busyKey === 'sync-resources' ? 'Eşitleniyor…' : 'Eşitle'}</span>
                        </button>
                      </div>
                    }
                  >
                    {showAddResource && (
                      <div className="bv-callout" style={{ marginBottom: 16 }}>
                        <strong style={{ marginBottom: 10 }}>Manuel Kaynak Ekle (silme yoktur; gerekirse pasifleştirilir)</strong>
                        <div className="bv-form-grid">
                          <label className="bv-field">
                            <span className="bv-field-label">Kod</span>
                            <input
                              className="bv-input"
                              aria-invalid={Boolean(formErrors.resource_code)}
                              value={manualResource.code}
                              onChange={(event) => {
                                setManualResource((form) => ({ ...form, code: event.target.value }));
                                if (formErrors.resource_code) setFormErrors((prev) => ({ ...prev, resource_code: '' }));
                              }}
                              placeholder="manual_resource"
                            />
                            {formErrors.resource_code && <span className="bv-field-error">{formErrors.resource_code}</span>}
                          </label>
                          <label className="bv-field">
                            <span className="bv-field-label">Ad</span>
                            <input
                              className="bv-input"
                              aria-invalid={Boolean(formErrors.resource_name)}
                              value={manualResource.name}
                              onChange={(event) => {
                                setManualResource((form) => ({ ...form, name: event.target.value }));
                                if (formErrors.resource_name) setFormErrors((prev) => ({ ...prev, resource_name: '' }));
                              }}
                            />
                            {formErrors.resource_name && <span className="bv-field-error">{formErrors.resource_name}</span>}
                          </label>
                          <div className="bv-field">
                            <span className="bv-field-label">Tür</span>
                            <PortalSelect
                              ariaLabel="Yeni kaynak türü"
                              value={manualResource.resource_type}
                              onChange={(value) => setManualResource((form) => ({ ...form, resource_type: value }))}
                              options={resourceCreateTypeOptions}
                            />
                          </div>
                          <label className="bv-field">
                            <span className="bv-field-label">Öncelik</span>
                            <input
                              className="bv-input"
                              type="number"
                              value={manualResource.priority}
                              onChange={(event) => setManualResource((form) => ({ ...form, priority: Number(event.target.value) }))}
                            />
                          </label>
                          <label className="bv-field bv-field--full">
                            <span className="bv-field-label">Açıklama</span>
                            <textarea
                              className="bv-textarea"
                              value={manualResource.description}
                              onChange={(event) => setManualResource((form) => ({ ...form, description: event.target.value }))}
                              rows={2}
                            />
                          </label>
                        </div>
                        <div className="bv-form-grid" style={{ marginTop: 10 }}>
                          <ToggleRow label="Şifrele" checked={manualResource.encrypt} onChange={(v) => setManualResource((f) => ({ ...f, encrypt: v }))} />
                          <ToggleRow label="Sıkıştır" checked={manualResource.compress} onChange={(v) => setManualResource((f) => ({ ...f, compress: v }))} />
                          <ToggleRow label="Geri yüklenebilir" checked={manualResource.is_restorable} onChange={(v) => setManualResource((f) => ({ ...f, is_restorable: v }))} />
                        </div>
                        <div className="bv-actions" style={{ marginTop: 12 }}>
                          <button type="button" className="bv-btn bv-btn--primary" onClick={handleCreateResource} disabled={busyKey === 'create-resource'}>
                            {busyKey === 'create-resource' ? 'Ekleniyor…' : 'Kaynağı Kaydet'}
                          </button>
                          <button type="button" className="bv-btn" onClick={() => setShowAddResource(false)}>Vazgeç</button>
                        </div>
                      </div>
                    )}

                    <div className="bv-toolbar">
                      <div className="bv-search">
                        <Search size={15} aria-hidden="true" />
                        <input
                          className="bv-input"
                          aria-label="Kaynak ara"
                          value={resourceQuery}
                          onChange={(event) => setResourceQuery(event.target.value)}
                          placeholder="Kaynak adı veya kodu ara…"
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
                    </div>

                    <div className="bv-table-wrap bv-table-wrap--resources">
                      <table className="bv-table bv-rtable">
                        <thead>
                          <tr>
                            <th>Kaynak</th>
                            <th>Tür</th>
                            <th>Açıklama</th>
                            <th>Aktif</th>
                            <th>Varsayılan</th>
                            <th>Şifrele</th>
                            <th>Sıkıştır</th>
                            <th>Geri yük.</th>
                            <th>Öncelik</th>
                            <th>İşlem</th>
                          </tr>
                        </thead>
                        <tbody>
                          {resources.map((resource) => (
                            <tr key={resource.id}>
                              <td className="is-primary" data-label="Kaynak">
                                <strong>{resource.name}</strong>
                                <small className="bv-mono">{resource.code}</small>
                              </td>
                              <td data-label="Tür">
                                <span className="bv-badge bv-badge--neutral">{resource.resource_type}</span>
                              </td>
                              <td className="is-block bv-desc-cell" data-label="Açıklama">
                                {resource.description || '-'}
                              </td>
                              {([
                                ['is_active', 'Aktif'],
                                ['is_default', 'Varsayılan'],
                                ['encrypt', 'Şifrele'],
                                ['compress', 'Sıkıştır'],
                                ['is_restorable', 'Geri yüklenir'],
                              ] as const).map(([field, label]) => (
                                <td key={field} data-label={label}>
                                  <InlineSwitch
                                    ariaLabel={`${resource.name} — ${label}`}
                                    checked={resource[field]}
                                    disabled={busyKey === `resource-${resource.id}`}
                                    onChange={(val) => handleResourcePatch(resource, { [field]: val })}
                                  />
                                </td>
                              ))}
                              <td data-label="Öncelik">
                                <input
                                  className="bv-number-input"
                                  type="number"
                                  aria-label={`${resource.name} — Öncelik`}
                                  value={resource.priority}
                                  disabled={busyKey === `resource-${resource.id}`}
                                  onChange={(event) => handleResourcePatch(resource, { priority: Number(event.target.value) })}
                                />
                              </td>
                              <td className="is-actions" data-label="İşlem">
                                <button
                                  type="button"
                                  className="bv-link-btn bv-link-btn--danger"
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
                </div>
              )}

              {/* ── TAB 5: YEDEK GEÇMİŞİ ── */}
              {activeTab === 'history' && (
                <div className="bv-stack-lg">
                  <Panel
                    title="Yedek Geçmişi"
                    description={`${artifactCount} arşiv · ara, doğrula, indir veya geri yüklemeye gönder`}
                    icon={<History size={17} />}
                  >
                    <div className="bv-toolbar">
                      <div className="bv-search">
                        <Search size={15} aria-hidden="true" />
                        <input
                          className="bv-input"
                          aria-label="Yedek ara"
                          value={historyQuery}
                          onChange={(event) => {
                            setHistoryQuery(event.target.value);
                            setHistoryPage(1);
                          }}
                          placeholder="Dosya adı veya SHA-256 ara…"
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

                    <div className="bv-table-wrap bv-table-wrap--history">
                      <table className="bv-table bv-rtable">
                        <thead>
                          <tr>
                            <th>Arşiv</th>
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
                              <td className="is-primary" data-label="Arşiv">
                                <strong>{artifact.filename}</strong>
                                <small className="bv-mono">{artifact.checksum || '-'}</small>
                                {artifact.remote_replicated === true && (
                                  <span className="bv-badge bv-badge--success" style={{ marginTop: 4 }}>Uzak (S3) kopyalı</span>
                                )}
                                {artifact.remote_replicated === false && (
                                  <span className="bv-badge bv-badge--warning" style={{ marginTop: 4 }}>S3 kopya başarısız</span>
                                )}
                              </td>
                              <td className="bv-nowrap" data-label="Durum"><StatusBadge status={artifact.status} /></td>
                              <td className="bv-nowrap" data-label="Tür">{KIND_LABELS[artifact.kind] || artifact.kind}</td>
                              <td className="bv-nowrap" data-label="Boyut">{formatBytes(artifact.size_bytes)}</td>
                              <td className="bv-nowrap" data-label="Tarih">{formatDate(artifact.started_at)}</td>
                              <td className="is-actions" data-label="İşlemler">
                                <div className="bv-actions" style={{ gap: 2 }}>
                                  <button type="button" className="bv-link-btn" onClick={() => handlePreview(artifact)} disabled={artifact.status !== 'completed' || busyKey === `preview-${artifact.id}`}>
                                    Ön izle
                                  </button>
                                  <button type="button" className="bv-link-btn" onClick={() => handleDownload(artifact)} disabled={artifact.status !== 'completed'}>
                                    <Download size={13} />
                                    <span>İndir</span>
                                  </button>
                                  <button type="button" className="bv-link-btn" onClick={() => handleVerify(artifact)} disabled={artifact.status !== 'completed'}>
                                    Doğrula
                                  </button>
                                  <button type="button" className="bv-link-btn" onClick={() => selectForRestore(artifact)} disabled={artifact.status !== 'completed'}>
                                    Geri yükle
                                  </button>
                                  {(artifact.status === 'failed' || artifact.status === 'cancelled') && (
                                    <button type="button" className="bv-link-btn" onClick={() => handleRetryBackup(artifact)} disabled={busyKey === 'create'}>
                                      Tekrar dene
                                    </button>
                                  )}
                                  <button type="button" className="bv-link-btn bv-link-btn--danger" onClick={() => handleDeleteBackup(artifact)}>
                                    <Trash2 size={13} />
                                    <span>Sil</span>
                                  </button>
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
                    <Panel
                      title={`Ön İzleme: ${previewArtifact?.filename || ''}`}
                      description="Manifest ve içerik özeti"
                      icon={<FileArchive size={17} />}
                      action={
                        <button type="button" className="bv-btn bv-btn--sm" onClick={() => { setPreviewData(null); setPreviewArtifact(null); }}>
                          <X size={13} />
                          <span>Kapat</span>
                        </button>
                      }
                    >
                      <JsonPreview data={previewData} />
                    </Panel>
                  )}
                </div>
              )}

              {/* ── TAB 6: GERİ YÜKLEME ── */}
              {activeTab === 'restore' && (
                <div className="bv-stack-lg">
                  {/* Guided 3-step workflow */}
                  <div className="bv-stepper" aria-label="Geri yükleme adımları">
                    <div className={cls('bv-step', restoreStep === 1 ? 'is-active' : 'is-done')}>
                      <span className="bv-step-num">1</span>
                      <div>
                        <strong>Arşiv seç veya yükle</strong>
                        <small>{selectedRestoreArtifact ? selectedRestoreArtifact.kind : 'Tamamlanmış v2 arşiv'}</small>
                      </div>
                    </div>
                    <div className={cls('bv-step', restoreStep === 2 ? 'is-active' : restoreStep > 2 && 'is-done')}>
                      <span className="bv-step-num">2</span>
                      <div>
                        <strong>Analiz ve ön kontrol</strong>
                        <small>Şema uyumu ve risk denemesi</small>
                      </div>
                    </div>
                    <div className={cls('bv-step', restoreStep === 3 && 'is-active')}>
                      <span className="bv-step-num">3</span>
                      <div>
                        <strong>Onayla ve geri yükle</strong>
                        <small>Otomatik güvenlik yedeği alınır</small>
                      </div>
                    </div>
                  </div>

                  <div className="bv-asymmetric">
                    <Panel title="Kurtarma Merkezi" description="Veriler değişmeden önce analiz ve deneme çalıştırın" icon={<RotateCcw size={17} />}>
                      <div className="bv-stack-lg">
                        <label className="bv-dropzone">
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
                          <span className="bv-dropzone-icon" aria-hidden="true">
                            <Upload size={18} />
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <strong>{busyKey === 'upload' ? 'Dosya yükleniyor…' : 'İndirilmiş yedek yükle (.zip / .zip.enc)'}</strong>
                            <small>Dosyayı sürükleyin veya seçin; sisteme eklendikten sonra analiz edilir.</small>
                          </div>
                        </label>

                        <div className="bv-field">
                          <span className="bv-field-label">Kayıtlı arşiv seç ({restoreCandidates.length} tamamlanmış)</span>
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
                          <div className="bv-inline-summary">
                            <StatusBadge status={selectedRestoreArtifact.status} />
                            <span>{formatBytes(selectedRestoreArtifact.size_bytes)}</span>
                            <span>{KIND_LABELS[selectedRestoreArtifact.kind] || selectedRestoreArtifact.kind}</span>
                            <span>{formatDate(selectedRestoreArtifact.started_at)}</span>
                          </div>
                        )}

                        <div className="bv-actions">
                          <button type="button" className="bv-btn" onClick={handleAnalyze} disabled={!restoreArtifactId || busyKey === 'analyze'}>
                            {busyKey === 'analyze' ? 'Analiz ediliyor…' : 'Analiz Et'}
                          </button>
                          <button type="button" className="bv-btn" onClick={handleDryRun} disabled={!restoreArtifactId || busyKey === 'dry-run'}>
                            {busyKey === 'dry-run' ? 'Kontrol ediliyor…' : 'Ön Kontrol (Deneme)'}
                          </button>
                        </div>

                        <div className="bv-danger-zone">
                          <div className="bv-danger-zone-title">
                            <ShieldAlert size={16} aria-hidden="true" />
                            <span>Kritik işlem onayı</span>
                          </div>
                          <p className="bv-field-help" style={{ color: 'inherit' }}>
                            Devam etmek için büyük harfle <strong>RESTORE</strong> yazın. Başlamadan önce otomatik güvenlik yedeği alınır.
                          </p>
                          <input
                            className="bv-input"
                            value={restoreConfirm}
                            onChange={(event) => setRestoreConfirm(event.target.value)}
                            placeholder="RESTORE"
                            autoComplete="off"
                            aria-label="Güvenlik onay metni"
                          />
                          {activeJob?.action === 'restore' && activeJob.status === 'running' ? (
                            <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                          ) : busyKey === 'restore' || restoreProgress > 0 ? (
                            <ProgressBar value={restoreProgress || 10} />
                          ) : null}
                          <div>
                            <button
                              type="button"
                              className="bv-btn bv-btn--danger"
                              onClick={handleRestore}
                              disabled={!restoreArtifactId || restoreConfirm !== 'RESTORE' || busyKey === 'restore'}
                            >
                              <RotateCcw size={14} />
                              <span>Geri Yüklemeyi Başlat</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    </Panel>

                    <div className="bv-stack-lg">
                      <Panel title="Geri Yükleme İş Durumu" description="Canlı aşama ve yüzde" icon={<Activity size={17} />}>
                        {activeJob?.action === 'restore' ? (
                          <JobProgress job={activeJob} onCancel={handleCancelJob} busy={busyKey === `cancel-job-${activeJob.id}`} />
                        ) : (
                          <EmptyState text="Geri yükleme başlatıldığında ilerleme burada görünür." />
                        )}
                      </Panel>

                      <Panel title="Analiz ve Şema Uyumu" description="Migration karşılaştırması ve arşiv özeti" icon={<Database size={17} />}>
                        <div className="bv-stack">
                          {schemaCompat && (
                            <div
                              className={cls(
                                'bv-callout',
                                schemaCompat.status === 'match' && 'bv-callout--success',
                                schemaCompat.status === 'mismatch' && 'bv-callout--warning',
                              )}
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
                                <p>Yedek ve mevcut sistem aynı seviyede ({schemaCompat.current_migrations?.count ?? '-'} migration).</p>
                              ) : (
                                <p>Django: yedek {schemaCompat.backup_django_version || '-'} / mevcut {schemaCompat.current_django_version || '-'}.</p>
                              )}
                            </div>
                          )}
                          {analyzeData ? <JsonPreview data={analyzeData} /> : <EmptyState text="Analiz sonucu henüz yok." />}
                        </div>
                      </Panel>

                      <Panel title="Ön Kontrol Sonucu" description="Deneme çalıştırması (veri değişmez)" icon={<ShieldCheck size={17} />}>
                        {dryRunData ? <JsonPreview data={dryRunData} /> : <EmptyState text="Ön kontrol sonucu henüz yok." />}
                      </Panel>
                    </div>
                  </div>
                </div>
              )}

              {/* ── TAB 7: GÜNLÜKLER ── */}
              {activeTab === 'logs' && (
                <Panel
                  title="İşlem Günlükleri"
                  description={`${logsCount} kayıt`}
                  icon={<ScrollText size={17} />}
                  action={
                    <a className="bv-btn bv-btn--sm" href={exportLogsHref} download="yedekleme-gunlukleri.csv">
                      <Download size={13} />
                      <span>CSV İndir</span>
                    </a>
                  }
                >
                  <div className="bv-toolbar">
                    <div className="bv-search">
                      <Search size={15} aria-hidden="true" />
                      <input
                        className="bv-input"
                        aria-label="Günlük içinde ara"
                        value={logsQuery}
                        onChange={(event) => {
                          setLogsQuery(event.target.value);
                          setLogsPage(1);
                        }}
                        placeholder="Adım, hata, dosya veya IP ara…"
                      />
                    </div>
                    <div className="bv-seg" role="radiogroup" aria-label="Sonuç filtresi">
                      {([
                        ['', 'Tümü'],
                        ['success', 'Başarılı'],
                        ['error', 'Hatalı'],
                      ] as const).map(([val, label]) => (
                        <button
                          key={val || 'all'}
                          type="button"
                          role="radio"
                          aria-checked={logsSuccess === val}
                          className={cls('bv-seg-btn', logsSuccess === val && 'is-active')}
                          onClick={() => {
                            setLogsSuccess(val);
                            setLogsPage(1);
                          }}
                        >
                          {label}
                        </button>
                      ))}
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
                  </div>

                  <div className="bv-table-wrap bv-table-wrap--logs">
                    <table className="bv-table bv-rtable">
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
                            <td className="bv-nowrap" data-label="Tarih">{formatDate(log.created_at)}</td>
                            <td className="is-primary bv-nowrap" data-label="İşlem">
                              <strong>{ACTION_LABELS[log.action] || log.action}</strong>
                            </td>
                            <td data-label="Adım">{log.step || '-'}</td>
                            <td className="bv-nowrap" data-label="Sonuç">
                              <span className={cls('bv-badge', log.success ? 'bv-badge--success' : 'bv-badge--danger')}>
                                <span className="bv-badge-dot" aria-hidden="true" />
                                {log.success ? 'Başarılı' : 'Hatalı'}
                              </span>
                            </td>
                            <td className="bv-nowrap" data-label="Süre">{log.duration_ms != null ? `${log.duration_ms} ms` : '-'}</td>
                            <td className="bv-nowrap bv-mono" data-label="IP">{log.ip_address || '-'}</td>
                            <td className="is-block bv-desc-cell" data-label="Hata">{log.error_message || '-'}</td>
                          </tr>
                        ))}
                        {logs.length === 0 && <TableEmpty colSpan={7} text="Günlük kaydı bulunamadı." />}
                      </tbody>
                    </table>
                  </div>

                  <PaginationBar page={logsPage} pageSize={LOG_PAGE_SIZE} total={logsCount} onChange={setLogsPage} />
                </Panel>
              )}

              {/* ── TAB 8: AYARLAR ── */}
              {activeTab === 'settings' && (
                <div className="bv-asymmetric">
                  <div className="bv-stack-lg">
                    <Panel title="Şifreleme ve Sıkıştırma" description="Varsayılan arşiv oluşturma tercihleri" icon={<Lock size={17} />}>
                      {settings ? (
                        <div className="bv-stack">
                          <ToggleRow
                            label="Şifreleme özelliği aktif"
                            description="Kapatılırsa otomatik yedeklerin şifrelemesi de kapanır"
                            checked={settings.encryption_enabled}
                            onChange={(val) => setSettings({ ...settings, encryption_enabled: val })}
                          />
                          <ToggleRow
                            label="Varsayılan olarak şifrele"
                            description="Yeni manuel ve otomatik yedekler şifreli başlar"
                            checked={settings.encryption_enabled && settings.default_encrypt}
                            disabled={!settings.encryption_enabled || !settings.encryption_key_available}
                            onChange={(val) => setSettings({ ...settings, default_encrypt: val })}
                          />
                          <ToggleRow
                            label="Varsayılan olarak sıkıştır"
                            description="Arşivler ZIP sıkıştırmasıyla oluşturulur"
                            checked={settings.default_compress}
                            onChange={(val) => setSettings({ ...settings, default_compress: val })}
                          />
                        </div>
                      ) : (
                        <EmptyState text="Ayarlar yüklenemedi." />
                      )}
                    </Panel>

                    <Panel title="E-posta Bildirimleri ve Notlar" description="Başarı ve hata uyarılarının gideceği adresler" icon={<Mail size={17} />}>
                      {settings ? (
                        <div className="bv-stack">
                          <ToggleRow
                            label="E-posta bildirimleri aktif"
                            checked={settings.notify_enabled}
                            onChange={(val) => setSettings({ ...settings, notify_enabled: val })}
                          />
                          <div className="bv-form-grid">
                            <ToggleRow
                              label="Başarılı işlemde bildir"
                              checked={settings.notify_on_success}
                              disabled={!settings.notify_enabled}
                              onChange={(val) => setSettings({ ...settings, notify_on_success: val })}
                            />
                            <ToggleRow
                              label="Hatada bildir"
                              checked={settings.notify_on_failure}
                              disabled={!settings.notify_enabled}
                              onChange={(val) => setSettings({ ...settings, notify_on_failure: val })}
                            />
                          </div>
                          <label className="bv-field">
                            <span className="bv-field-label">Bildirim e-postaları (virgülle ayırın)</span>
                            <input
                              className="bv-input"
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
                            {formErrors.notify_emails && <span className="bv-field-error">{formErrors.notify_emails}</span>}
                          </label>
                          {settings.notify_enabled && settings.email_configured === false && (
                            <div className="bv-callout bv-callout--danger">
                              SMTP yapılandırılmadı. <code>/etc/lms/env</code> içine EMAIL_HOST, EMAIL_HOST_USER ve EMAIL_HOST_PASSWORD ekleyip backend servisini yeniden başlatın.
                            </div>
                          )}
                          {settings.notify_enabled && settings.email_configured && (
                            <div className="bv-callout bv-callout--success">
                              Gönderen: <strong>{settings.default_from_email || '-'}</strong>
                            </div>
                          )}
                          <label className="bv-field">
                            <span className="bv-field-label">Notlar</span>
                            <textarea
                              className="bv-textarea"
                              value={settings.notes}
                              onChange={(event) => setSettings({ ...settings, notes: event.target.value })}
                              rows={4}
                              placeholder="Saklama politikası veya operasyon notları…"
                            />
                          </label>
                          <div className="bv-actions">
                            <button type="button" className="bv-btn bv-btn--primary" onClick={handleSaveSettings} disabled={busyKey === 'settings'}>
                              {busyKey === 'settings' ? 'Kaydediliyor…' : 'Ayarları Kaydet'}
                            </button>
                            <button type="button" className="bv-btn" onClick={handleTestNotificationEmail} disabled={!settings.notify_enabled || busyKey === 'settings-test-email'}>
                              <Mail size={14} />
                              <span>{busyKey === 'settings-test-email' ? 'Gönderiliyor…' : 'Test maili gönder'}</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <EmptyState text="Ayarlar yüklenemedi." />
                      )}
                    </Panel>
                  </div>

                  <Panel title="Format ve Anahtar" description="Depolama yolu ve arşiv sürümü" icon={<ShieldCheck size={17} />}>
                    <div className="bv-stack">
                      <div className="bv-kv-list">
                        <KeyValue label="Yerel depo" value={settings?.local_root || '-'} mono />
                        <KeyValue label="Format sürümü" value={settings?.format_version || '2.0'} />
                        <KeyValue label="Anahtar durumu" value={settings?.encryption_key_available ? 'Hazır' : 'Eksik'} />
                      </div>
                      {settings?.key_fingerprint && (
                        <CopyChip label="Anahtar izi" value={settings.key_fingerprint} />
                      )}
                      <div className="bv-callout bv-callout--info">
                        Yalnızca format v2.0 arşivleri desteklenir; eski (legacy) formatlar işlenmez.
                      </div>
                    </div>
                  </Panel>
                </div>
              )}
            </>
          )}
        </main>
      </div>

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
