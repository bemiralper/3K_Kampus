import { apiGet, apiPost, apiPut, apiDelete, apiPatch, apiPostForm, resolveApiUrl, type ApiResponse } from './api';

const BASE = '/yedekleme/api';

function listUrl(path: string, query: string): string {
  return query ? `${BASE}/${path}/?${query}` : `${BASE}/${path}/`;
}

export interface BackupArtifact {
  id: number;
  filename: string;
  size_bytes: number;
  checksum: string;
  status: string;
  kind: string;
  trigger: string;
  resource_codes: string[];
  encrypted: boolean;
  remote_replicated?: boolean | null;
  format_version: string;
  manifest: Record<string, unknown>;
  started_at: string | null;
  finished_at: string | null;
  duration_ms: number | null;
  created_by: number | null;
  created_by_name?: string | null;
  error_message: string;
}

export interface BackupResource {
  id: number;
  code: string;
  name: string;
  resource_type: string;
  description: string;
  handler_key: string;
  config: Record<string, unknown>;
  is_active: boolean;
  is_default: boolean;
  encrypt: boolean;
  compress: boolean;
  priority: number;
  is_restorable: boolean;
  source_app: string;
  is_system: boolean;
  updated_at?: string | null;
}

export interface AutomationHealth {
  enabled: boolean;
  scheduler_last_seen_at: string | null;
  scheduler_age_seconds: number | null;
  scheduler_ok: boolean;
  last_auto_backup_at: string | null;
  next_run_at: string | null;
  overdue: boolean;
  warnings: string[];
}

export interface DashboardData {
  latest_backup: BackupArtifact | null;
  total_backups: number;
  total_size_bytes: number;
  active_jobs?: BackupJob[];
  schedule: {
    frequency: string;
    hour: number;
    minute: number;
    enabled: boolean;
    kind: string;
    max_artifacts: number;
    max_age_days?: number;
    auto_delete_old: boolean;
    last_run_at: string | null;
    last_run_status?: string | null;
    last_run_message?: string | null;
    last_run_artifact?: BackupArtifact | null;
  };
  last_success: { action: string | null; step: string | null; created_at: string | null };
  last_error: {
    action: string | null;
    step: string | null;
    error_message: string | null;
    created_at: string | null;
    resolved?: boolean;
  };
  disk?: { total_bytes: number; used_bytes: number; free_bytes: number } | null;
  automation?: AutomationHealth;
  retention?: { min_keep: number };
  resources: { total: number; active: number };
  config: {
    local_root: string;
    encryption_key_available: boolean;
    key_fingerprint: string | null;
    format_version: string;
  };
  remote?: {
    enabled: boolean;
    provider: 's3' | 'local';
    bucket: string | null;
  };
}

export interface ScheduleData {
  frequency: string;
  hour: number;
  minute: number;
  enabled: boolean;
  kind: string;
  resource_codes: string[];
  max_artifacts: number;
  max_age_days?: number;
  chat_attachment_days?: number;
  auto_delete_old: boolean;
  encrypt: boolean;
  last_run_at: string | null;
  last_run_status?: string | null;
  last_run_message?: string | null;
  last_run_artifact?: BackupArtifact | null;
}

export interface BackupSettingsData {
  encryption_enabled: boolean;
  default_encrypt: boolean;
  default_compress: boolean;
  notify_enabled: boolean;
  notify_emails: string;
  notify_on_success: boolean;
  notify_on_failure: boolean;
  notes: string;
  encryption_key_available: boolean;
  key_fingerprint: string | null;
  local_root: string;
  format_version: string;
  legacy_format_supported: boolean;
  email_configured?: boolean;
  default_from_email?: string;
}

export interface BackupJob {
  id: number;
  artifact_id: number | null;
  action: string;
  status: string;
  phase: string;
  progress: number;
  message: string;
  result: Record<string, unknown>;
  error_message: string;
  started_at: string | null;
  finished_at: string | null;
}

export interface OperationLog {
  id: number;
  action: string;
  step: string;
  success: boolean;
  error_message: string;
  metadata: Record<string, unknown>;
  duration_ms: number | null;
  artifact_id: number | null;
  job_id: number | null;
  user_id: number | null;
  ip_address: string | null;
  created_at: string | null;
}

export function formatBytes(n: number): string {
  if (!n || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fetchDashboard(): Promise<ApiResponse<DashboardData>> {
  return apiGet<DashboardData>(`${BASE}/dashboard/`);
}

export function fetchResources(params?: Record<string, string | number>): Promise<
  ApiResponse<{
    results: BackupResource[];
    count: number;
    page: number;
    page_size: number;
    resource_types: Array<{ value: string; label: string }>;
  }>
> {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => qs.set(k, String(v)));
  const q = qs.toString();
  return apiGet(listUrl('resources', q));
}

export function createResource(data: Partial<BackupResource>): Promise<ApiResponse<{ resource: BackupResource }>> {
  return apiPost(`${BASE}/resources/`, data);
}

export async function patchResource(
  id: number,
  data: Partial<BackupResource>,
): Promise<ApiResponse<{ resource: BackupResource }>> {
  return apiPatch(`${BASE}/resources/${id}/`, data);
}

export function deactivateResource(id: number): Promise<ApiResponse<{ resource: BackupResource }>> {
  return apiPost(`${BASE}/resources/${id}/deactivate/`, {});
}

export function syncResources(deactivateMissing = false): Promise<ApiResponse<Record<string, number>>> {
  return apiPost(`${BASE}/resources/sync/`, { deactivate_missing: deactivateMissing });
}

export function fetchBackups(params?: Record<string, string | number>): Promise<
  ApiResponse<{ results: BackupArtifact[]; count: number; page: number; page_size: number }>
> {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => qs.set(k, String(v)));
  const q = qs.toString();
  return apiGet(listUrl('backups', q));
}

/** 201: yedek bitti. 202 (accepted): arka planda sürüyor, iş kartından izlenir. */
export type BackupStartResponse = {
  artifact: BackupArtifact;
  job: BackupJob;
  accepted?: boolean;
  message?: string;
};

export function createBackup(payload: {
  kind: string;
  resource_codes?: string[];
  encrypt?: boolean;
  compress?: boolean;
  // Opsiyonel çoklu kurum kapsamı (yalnızca tablo-seviye kaynaklar yedeklenir).
  kurum_id?: number;
  sube_id?: number;
  egitim_yili_id?: number;
}): Promise<ApiResponse<BackupStartResponse>> {
  return apiPost(`${BASE}/backups/`, payload);
}

export function previewBackup(id: number): Promise<ApiResponse<Record<string, unknown>>> {
  return apiGet(`${BASE}/backups/${id}/preview/`);
}

export function verifyBackup(id: number): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost(`${BASE}/backups/${id}/verify/`, {});
}

export function analyzeBackup(id: number): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost(`${BASE}/backups/${id}/analyze/`, {});
}

export function dryRunBackup(id: number): Promise<ApiResponse<Record<string, unknown>>> {
  return apiPost(`${BASE}/backups/${id}/dry-run/`, {});
}

export function restoreBackup(id: number, confirm: string): Promise<ApiResponse<{ accepted?: boolean; job: BackupJob; message?: string }>> {
  return apiPost(`${BASE}/backups/${id}/restore/`, { confirm });
}

export function cleanupStaleJobs(minutes = 15): Promise<ApiResponse<{ cleaned_jobs: number; max_age_minutes: number }>> {
  return apiPost(`${BASE}/jobs/cleanup-stale/`, { minutes });
}

export function cancelJob(id: number, reason?: string): Promise<ApiResponse<{ cancelled: boolean; job: BackupJob; message?: string }>> {
  return apiPost(`${BASE}/jobs/${id}/cancel/`, { reason: reason || 'Manuel iptal' });
}

export function deleteBackup(id: number): Promise<ApiResponse<{ deleted: boolean }>> {
  return apiDelete(`${BASE}/backups/${id}/delete/`);
}

export function fetchSchedule(): Promise<ApiResponse<ScheduleData>> {
  return apiGet(`${BASE}/schedule/`);
}

export function updateSchedule(data: Partial<ScheduleData>): Promise<ApiResponse<{ updated: boolean; schedule?: ScheduleData }>> {
  return apiPut(`${BASE}/schedule/`, data);
}

export function runScheduleNow(): Promise<ApiResponse<BackupStartResponse & { schedule?: ScheduleData }>> {
  return apiPost(`${BASE}/schedule/run/`, {});
}

export function uploadBackup(file: File): Promise<ApiResponse<{ artifact: BackupArtifact; import: Record<string, unknown> }>> {
  const form = new FormData();
  form.append('file', file);
  return apiPostForm(`${BASE}/backups/upload/`, form);
}

export function fetchSettings(): Promise<ApiResponse<BackupSettingsData>> {
  return apiGet(`${BASE}/settings/`);
}

export function updateSettings(data: Partial<BackupSettingsData>): Promise<ApiResponse<{ updated: boolean }>> {
  return apiPut(`${BASE}/settings/`, data);
}

export function sendTestNotificationEmail(recipients?: string): Promise<
  ApiResponse<{ sent: boolean; count: number; recipients: string[] }>
> {
  return apiPost(`${BASE}/settings/test-email/`, recipients ? { recipients } : {});
}

export function logsExportUrl(params?: Record<string, string | number>): string {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== '' && v !== undefined && v !== null) qs.set(k, String(v));
  });
  const q = qs.toString();
  return resolveApiUrl(q ? `${BASE}/logs/export/?${q}` : `${BASE}/logs/export/`);
}

export function fetchLogs(params?: Record<string, string | number>): Promise<
  ApiResponse<{ results: OperationLog[]; count: number; page?: number; page_size?: number }>
> {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => qs.set(k, String(v)));
  const q = qs.toString();
  return apiGet(listUrl('logs', q));
}

export function purgeBackups(): Promise<ApiResponse<{ deleted: number; adopted?: number; protected?: number }>> {
  return apiPost(`${BASE}/purge/`, {});
}

export function fetchJob(id: number): Promise<ApiResponse<{ job: BackupJob }>> {
  return apiGet(`${BASE}/jobs/${id}/`);
}

export async function downloadBackup(id: number, fallbackFilename: string): Promise<void> {
  const { describeHttpStatus, extractApiError } = await import('./api');
  const url = resolveApiUrl(`${BASE}/backups/${id}/download/`);
  // Önce hafif yoklama (dosya yok / yetki / durum hatası metin olarak gösterilsin);
  // arşivin kendisi tek istekle tarayıcıya akar ve günlüğe bir kez yazılır.
  const probe = await fetch(`${url}?probe=1`, { method: 'GET', credentials: 'include' });
  let filename = fallbackFilename;
  if (!probe.ok) {
    let errMsg = `Yedek indirilemedi. ${describeHttpStatus(probe.status)}`;
    try {
      const data = await probe.json();
      errMsg = extractApiError(data, probe, errMsg);
    } catch {
      /* keep errMsg */
    }
    throw new Error(errMsg);
  }
  try {
    const data = (await probe.json()) as { filename?: string };
    if (data.filename) filename = data.filename;
  } catch {
    /* fallback filename */
  }
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
