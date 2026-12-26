// İletişim Merkezi — API client

import { isSessionExpiredResponse, notifySessionExpired } from '@/lib/api';
import { MAX_ATTACHMENT_BYTES, formatMegabytes } from '@/lib/attachment-policy';
import { dedupeAsync } from '@/lib/dedupe-fetch';

/** Doğum günü görseli sınırı — sunucudaki `birthday_media_service.MAX_BYTES` ile aynı. */
const BIRTHDAY_MEDIA_MAX_BYTES = 5 * 1024 * 1024;

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8000';

const STORAGE_KEYS = {
  activeKurum: '3k_active_kurum',
  activeSube: '3k_active_sube',
  activeEgitimYili: '3k_active_egitim_yili',
};

function readContextId(storageKey: string): string | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(storageKey);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (typeof parsed === 'number') return String(parsed);
    if (typeof parsed === 'string' && parsed.trim()) return parsed.trim();
    if (parsed && typeof parsed === 'object' && 'id' in parsed && parsed.id != null) {
      return String(parsed.id);
    }
  } catch {
    if (raw.trim()) return raw.trim();
  }
  return null;
}

function getContextHeaders(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  const headers: Record<string, string> = {};
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const subeId = readContextId(STORAGE_KEYS.activeSube);
  const egitimYiliId = readContextId(STORAGE_KEYS.activeEgitimYili);
  if (kurumId) headers['X-Kurum-ID'] = kurumId;
  if (subeId) headers['X-Sube-ID'] = subeId;
  if (egitimYiliId) headers['X-Egitim-Yili-ID'] = egitimYiliId;
  return headers;
}

function getCsrfToken(): string | null {
  if (typeof document === 'undefined') return null;
  for (const cookie of document.cookie.split(';')) {
    const [name, value] = cookie.trim().split('=');
    if (name === 'lms_csrftoken') return value;
  }
  return null;
}

function communicationApiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  if (typeof window !== 'undefined') {
    return `/api/communication${normalized}`;
  }
  return `${BACKEND_URL}/api/communication${normalized}`;
}

const REQUEST_TIMEOUT_MS = 45_000;
/** Taslak oluşturma kitle çözümlemesi için; onay artık arka planda kuyruklar. */
const CAMPAIGN_MUTATION_TIMEOUT_MS = 90_000;

/**
 * 24 saatlik serbest mesaj penceresi kapalı — Meta onaylı şablon gerekir.
 * Sohbet ekranı bunu yakalayıp şablon seçiciyi açar.
 */
export class SessionWindowClosedError extends Error {
  readonly session?: ConversationSessionInfo;

  constructor(message: string, session?: ConversationSessionInfo) {
    super(message);
    this.name = 'SessionWindowClosedError';
    this.session = session;
  }
}

export interface WhatsAppAccountDependencies {
  meta_templates: number;
  notification_bindings: number;
  conversations: number;
  campaigns: number;
  total: number;
}

/** Pasif hesabı kalıcı silerken bağlı kayıt varsa fırlatılır (409). */
export class AccountDeleteBlockedError extends Error {
  readonly code = 'has_dependencies';
  readonly dependencies: WhatsAppAccountDependencies;

  constructor(message: string, dependencies: WhatsAppAccountDependencies) {
    super(message);
    this.name = 'AccountDeleteBlockedError';
    this.dependencies = dependencies;
  }
}

function errorFromBody(body: Record<string, unknown>, status: number): Error {
  const raw = body.error ?? body.detail ?? body.details;
  const message =
    (Array.isArray(raw) ? raw.join(', ') : typeof raw === 'string' ? raw : '') ||
    (raw && typeof raw === 'object' ? Object.values(raw).flat().join(', ') : '') ||
    `HTTP ${status}`;
  if (body.session_expired) {
    return new SessionWindowClosedError(
      message,
      body.session as ConversationSessionInfo | undefined,
    );
  }
  if (body.code === 'has_dependencies' && body.dependencies && typeof body.dependencies === 'object') {
    return new AccountDeleteBlockedError(
      message,
      body.dependencies as WhatsAppAccountDependencies,
    );
  }
  return new Error(message);
}

async function request<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number } = {},
): Promise<T> {
  const { timeoutMs = REQUEST_TIMEOUT_MS, ...fetchOptions } = options;
  const csrf = getCsrfToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...getContextHeaders(),
    ...(fetchOptions.headers as Record<string, string> || {}),
  };
  if (csrf && fetchOptions.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(fetchOptions.method)) {
    headers['X-CSRFToken'] = csrf;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const parentSignal = fetchOptions.signal;
  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) controller.abort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const response = await fetch(communicationApiUrl(path), {
      credentials: 'include',
      cache: 'no-store',
      ...fetchOptions,
      headers,
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      if (isSessionExpiredResponse(response.status, body)) {
        // Rozet/inbox yoklamaları oturum düştükten sonra sonsuza dek 401 üretmesin
        notifySessionExpired();
      }
      throw errorFromBody(body, response.status);
    }

    if (response.status === 204) return {} as T;
    return response.json();
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('İstek zaman aşımına uğradı. Sayfayı yenileyip tekrar deneyin.');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

export interface ConversationSlaInfo {
  first_unanswered_at?: string | null;
  last_customer_message_at?: string | null;
  last_reply_at?: string | null;
  waiting_seconds?: number | null;
  breached?: boolean;
}

/** WhatsApp 24 saatlik serbest mesaj penceresi */
export interface ConversationSessionInfo {
  state: 'OPEN' | 'EXPIRED' | 'NEVER' | 'NA' | string;
  is_open: boolean;
  label: string;
  notice: string;
  last_inbound_at?: string | null;
  expires_at?: string | null;
  seconds_left: number;
  window_hours: number;
}

export interface ConversationTagItem {
  id: string;
  slug: string;
  name: string;
  color: string;
}

export interface ConversationListItem {
  id: string;
  channel: string;
  contact_phone: string;
  contact_type: string;
  contact_name?: string;
  veli_ad?: string;
  ogrenci_ad?: string;
  /** Veli sohbetinde bağlı öğrenci adları (çok çocuklu ailelerde birden fazla). */
  ogrenci_adlari?: string[];
  kurum_ad?: string;
  sube?: string;
  profil_foto?: string | null;
  status: string;
  subject: string;
  department?: string;
  last_message_at: string | null;
  last_message_preview: string;
  unread_count_coach: number;
  ogrenci_id?: number | null;
  veli_id?: number | null;
  assigned_coach_id?: number | null;
  assigned_coach_name?: string;
  claimed_by_user_id?: number | null;
  claimed_by_name?: string;
  claim_version?: number;
  first_unanswered_at?: string | null;
  last_customer_message_at?: string | null;
  last_reply_at?: string | null;
  needs_support_at?: string | null;
  archived_at?: string | null;
  tags?: ConversationTagItem[];
  sla?: ConversationSlaInfo;
  session?: ConversationSessionInfo;
  can_claim?: boolean;
  created_at: string;
  /** Sohbetler ekranı — kullanıcıya özel durum ve filtre alanları */
  contact_kind?: ChatContactKind;
  pinned_at?: string | null;
  muted_until?: string | null;
  is_pinned?: boolean;
  is_muted?: boolean;
  awaiting_reply?: boolean;
  /** Sohbeti silme, mesaj sabitleme ve başkasının mesajını silme yetkisi. */
  can_moderate?: boolean;
}

/** Sohbet listesi kişi grubu — filtre sekmeleriyle birebir eşleşir. */
export type ChatContactKind = 'ogrenci' | 'veli' | 'koc' | 'ogretmen' | 'diger';

export const MESSAGE_STATUS_LABELS: Record<string, string> = {
  PENDING: "Bekliyor",
  SENDING: "Gönderiliyor",
  SENT: "Gönderildi",
  DELIVERED: "İletildi",
  READ: "Okundu",
  FAILED: "Başarısız",
  CANCELLED: "İptal",
};

/** Giden mesaj durumunu Türkçe etikete çevir. */
export function formatMessageStatus(status: string | null | undefined): string {
  if (!status) return "";
  return MESSAGE_STATUS_LABELS[status] ?? status.toLowerCase();
}

export interface MessageAttachmentItem {
  id: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  file_url: string;
}

export interface MessageReactionItem {
  id: string;
  emoji: string;
  reacted_by?: number | null;
  reacted_by_name?: string;
  created_at: string;
}

export interface MessageReplyPreview {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  message_type: string;
  body: string;
  created_at: string;
  attachments?: MessageAttachmentItem[];
}

export interface MessageItem {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  message_type: string;
  body: string;
  status: string;
  provider_message_id?: string;
  sender_user_id?: number | null;
  sender_name?: string;
  source_module?: string;
  failed_reason?: string;
  sent_at?: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  created_at: string;
  attachments?: MessageAttachmentItem[];
  reactions?: MessageReactionItem[];
  reply_to?: MessageReplyPreview | null;
  is_starred?: boolean;
  is_forwarded?: boolean;
  is_pinned?: boolean;
  pinned_at?: string | null;
}

export interface ConversationsResponse {
  conversations: ConversationListItem[];
  total: number;
  offset?: number;
  has_more?: boolean;
  /** İmleç sayfalaması: bir sonraki sayfa için `cursor` parametresi; yoksa null. */
  next_cursor?: string | null;
}

export interface MessagesResponse {
  messages: MessageItem[];
  total: number;
  has_more: boolean;
  incremental?: boolean;
  /** `after=` yanıtında sınıra takılan yeni mesaj kaldı — son sayfa baştan yüklenmeli. */
  has_more_after?: boolean;
  /** Sohbette sabitlenmiş mesaj (varsa) — timeline üstünde şerit olarak gösterilir. */
  pinned_message?: MessageItem | null;
}

export interface WhatsAppConfig {
  configured?: boolean;
  id?: string;
  phone_number_id?: string;
  waba_id?: string;
  app_id?: string;
  /** Verify token sunucudan okunmaz; yalnız tanımlı olup olmadığı döner. */
  has_verify_token?: boolean;
  display_phone?: string;
  is_active?: boolean;
  has_token?: boolean;
  webhook_event_count?: number;
  webhook_last_received_at?: string | null;
  webhook_last_error?: string;
  webhook_callback_path?: string;
}

export type ConversationFilter = 'all' | 'unread' | 'archived' | 'mine' | 'new' | 'needs_support' | 'unassigned';
export type ConversationPeriod = '7d' | '30d' | 'year' | 'all';

export async function fetchConversations(params?: {
  filter?: ConversationFilter;
  inbox?: ConversationFilter;
  period?: ConversationPeriod;
  search?: string;
  ogrenci_id?: number;
  channel_config_id?: string;
  account_id?: string;
  department?: string;
}): Promise<ConversationsResponse> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  const inbox = params?.inbox || params?.filter;
  if (inbox === 'unread') search.set('unread', '1');
  else if (inbox === 'archived') {
    search.set('archived', '1');
    search.set('inbox', 'archived');
  } else if (inbox && inbox !== 'all') {
    search.set('inbox', inbox);
  }
  if (params?.period) search.set('period', params.period);
  if (params?.search) search.set('search', params.search);
  if (params?.ogrenci_id) search.set('ogrenci_id', String(params.ogrenci_id));
  if (params?.department) search.set('department', params.department);
  const accountId = params?.channel_config_id || params?.account_id;
  if (accountId) search.set('channel_config_id', accountId);
  const qs = search.toString();
  return request<ConversationsResponse>(`/conversations/${qs ? `?${qs}` : ''}`);
}

export async function claimConversation(
  conversationId: string,
  claimVersion?: number,
): Promise<ConversationListItem> {
  const body: Record<string, unknown> = {};
  if (claimVersion != null) body.claim_version = claimVersion;
  return request<ConversationListItem>(`/conversations/${conversationId}/claim/`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export async function transferConversation(
  conversationId: string,
  toUserId: number,
  reason?: string,
): Promise<ConversationListItem> {
  return request<ConversationListItem>(`/conversations/${conversationId}/transfer/`, {
    method: 'POST',
    body: JSON.stringify({ to_user_id: toUserId, reason: reason || '' }),
  });
}

export interface TransferCandidate {
  user_id: number;
  personel_id: number;
  name: string;
  email?: string;
  sube_ad?: string;
}

export async function fetchTransferCandidates(
  query: string,
): Promise<{ candidates: TransferCandidate[]; total: number }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const params = new URLSearchParams();
  if (kurumId) params.set('kurum_id', kurumId);
  if (query.trim()) params.set('q', query.trim());
  const qs = params.toString() ? `?${params}` : '';
  return request(`/transfer-candidates/${qs}`);
}

export async function fetchConversationNotes(conversationId: string): Promise<{
  notes: Array<{
    id: string;
    body: string;
    author_id?: number | null;
    author_name?: string;
    edit_history?: unknown[];
    created_at?: string | null;
    updated_at?: string | null;
  }>;
}> {
  return request(`/conversations/${conversationId}/notes/`);
}

export async function createConversationNote(
  conversationId: string,
  body: string,
): Promise<{ id: string; body: string }> {
  return request(`/conversations/${conversationId}/notes/`, {
    method: 'POST',
    body: JSON.stringify({ body }),
  });
}

export async function fetchTagCatalog(): Promise<{ tags: ConversationTagItem[] }> {
  return request('/tags/');
}

export async function setConversationTags(
  conversationId: string,
  slugs: string[],
): Promise<ConversationListItem> {
  return request<ConversationListItem>(`/conversations/${conversationId}/tags/`, {
    method: 'POST',
    body: JSON.stringify({ slugs }),
  });
}

export interface CommunicationDashboardCount {
  key: string;
  label: string;
  count: number;
}

export interface CommunicationDashboardAlert {
  key: string;
  tone: "danger" | "warn" | "info" | string;
  label: string;
  href?: string;
}

export interface WorkerHealthItem {
  key: string;
  label: string;
  last_run_at: string | null;
  age_seconds: number | null;
  status: 'ok' | 'stale' | 'error' | 'unknown' | string;
  summary?: Record<string, number>;
  error?: string;
}

export interface CommunicationDashboardData {
  active_conversations: number;
  waiting_conversations: number;
  sla_breaches: number;
  /** Koça atanmamış aktif sohbet */
  unassigned_active?: number;
  by_coach_active: Array<{
    assigned_coach_id: number;
    coach_name?: string;
    count: number;
  }>;
  by_coach_reply_time: Array<{
    assigned_coach_id: number;
    coach_name?: string;
    avg_reply_seconds: number | null;
    sample_count: number;
  }>;
  daily_inbound: number;
  daily_outbound: number;
  yesterday_inbound?: number;
  yesterday_outbound?: number;
  today_failed?: number;
  busy_hours: Array<{ hour: number; count: number }>;
  daily_trend?: Array<{
    date: string;
    label: string;
    inbound: number;
    outbound: number;
    failed: number;
  }>;
  by_status?: CommunicationDashboardCount[];
  by_department?: CommunicationDashboardCount[];
  by_contact_type?: CommunicationDashboardCount[];
  by_source?: CommunicationDashboardCount[];
  today_delivery?: CommunicationDashboardCount[];
  queue?: { pending: number; sending: number; failed: number; failed_archive?: number };
  campaigns?: { active: number; today: number };
  accounts?: Array<{
    id: string;
    name: string;
    display_phone: string;
    is_active: boolean;
    department: string;
    department_label: string;
    today_outbound: number;
  }>;
  recent_failures?: Array<{
    id: string;
    at: string;
    source_module: string;
    source_label: string;
    contact_name: string;
    contact_phone?: string;
    reason: string;
  }>;
  sla_aging?: CommunicationDashboardCount[];
  alerts?: CommunicationDashboardAlert[];
  worker_health?: WorkerHealthItem[];
  unanswered_messages: number;
  generated_at: string;
  refresh_seconds?: number;
}

export async function fetchCommunicationDashboard(): Promise<CommunicationDashboardData> {
  return request<CommunicationDashboardData>('/dashboard/');
}

export type CommunicationDepartment =
  | 'COACHING'
  | 'ACCOUNTING'
  | 'SECRETARIAT'
  | 'GUIDANCE'
  | 'ADMISSIONS'
  | 'MANAGEMENT';

export type RoutingContactType = 'RAW_PHONE' | 'OGRENCI' | 'VELI' | 'PERSONEL';
export type RoutingQueueLabel = 'new' | 'mine' | 'needs_support';
export type RoutingQueueBehavior = 'unclaimed' | 'assign_coach' | 'needs_support';
export type RoutingSetStatus = 'NEW' | 'WAITING' | 'NEEDS_SUPPORT';

export interface RoutingRuleConditions {
  has_coach?: boolean | null;
  contact_types?: RoutingContactType[];
  queue?: RoutingQueueLabel | '';
}

export interface RoutingRuleActions {
  set_department?: CommunicationDepartment | string;
  queue_behavior?: RoutingQueueBehavior | '';
  set_status?: RoutingSetStatus | '';
  notify_roles?: string[];
}

export interface RoutingRule {
  id: string;
  name: string;
  department: CommunicationDepartment | string;
  is_active: boolean;
  priority: number;
  conditions: RoutingRuleConditions;
  actions: RoutingRuleActions;
}

export interface RoutingRuleWritePayload {
  name: string;
  department: CommunicationDepartment | string;
  priority?: number;
  is_active?: boolean;
  conditions?: RoutingRuleConditions;
  actions?: RoutingRuleActions;
}

export async function fetchRoutingRules(): Promise<{ rules: RoutingRule[] }> {
  return request('/routing-rules/');
}

export async function createRoutingRule(
  payload: RoutingRuleWritePayload,
): Promise<RoutingRule> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/routing-rules/', {
    method: 'POST',
    body: JSON.stringify({ ...payload, kurum_id: kurumId }),
  });
}

export async function updateRoutingRule(
  id: string,
  payload: Partial<RoutingRuleWritePayload>,
): Promise<RoutingRule> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/routing-rules/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify({ ...payload, kurum_id: kurumId }),
  });
}

export async function deleteRoutingRule(id: string): Promise<void> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  await request(`/routing-rules/${id}/${qs}`, { method: 'DELETE' });
}

export const DEPARTMENT_LABELS: Record<string, string> = {
  COACHING: 'Koçluk',
  ACCOUNTING: 'Muhasebe',
  SECRETARIAT: 'Sekreterya',
  GUIDANCE: 'Rehberlik',
  ADMISSIONS: 'Kayıt Ofisi',
  MANAGEMENT: 'Yönetim',
};

export const ROUTING_CONTACT_TYPE_LABELS: Record<RoutingContactType, string> = {
  RAW_PHONE: 'Bilinmeyen numara',
  OGRENCI: 'Öğrenci',
  VELI: 'Veli',
  PERSONEL: 'Personel',
};

export const ROUTING_QUEUE_BEHAVIOR_LABELS: Record<RoutingQueueBehavior, string> = {
  unclaimed: 'Yeni Gelenler (üstlenilmemiş)',
  assign_coach: 'Koça ata / Bekliyor',
  needs_support: 'Destek Gerekiyor',
};

export interface NotificationSummary {
  unread_count: number;
  unread_conversations: number;
  cards?: ConversationListItem[];
}

export async function fetchNotificationSummary(options?: {
  department?: string;
  /** false: yalnız sayılar — rozetler kart listesini çekmez. */
  cards?: boolean;
}): Promise<NotificationSummary> {
  const search = new URLSearchParams();
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  if (kurumId) search.set('kurum_id', kurumId);
  if (options?.department) search.set('department', options.department);
  if (options?.cards === false) search.set('cards', '0');
  const qs = search.toString();
  const key = `comm_notif_summary:${qs}`;
  return dedupeAsync(key, () =>
    request<NotificationSummary>(`/notifications/summary/${qs ? `?${qs}` : ''}`),
  );
}

export async function fetchConversationMessages(
  conversationId: string,
  params?: { limit?: number; before?: string; after?: string },
): Promise<MessagesResponse> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  if (params?.limit) search.set('limit', String(params.limit));
  if (params?.before) search.set('before', params.before);
  if (params?.after) search.set('after', params.after);
  const qs = search.toString();
  return request<MessagesResponse>(
    `/conversations/${conversationId}/messages/${qs ? `?${qs}` : ''}`,
  );
}

export async function retryFailedMessage(
  conversationId: string,
  messageId: string,
): Promise<MessageItem> {
  return request<MessageItem>(
    `/conversations/${conversationId}/messages/${messageId}/retry/`,
    { method: 'POST', body: JSON.stringify({}) },
  );
}

export async function sendConversationMessage(
  conversationId: string,
  text: string,
  options?: { attachmentFile?: File; attachmentId?: string; replyToMessageId?: string },
): Promise<MessageItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);

  if (options?.attachmentFile) {
    const csrf = getCsrfToken();
    const form = new FormData();
    form.append('text', text);
    form.append('kurum_id', kurumId || '');
    form.append('process_immediately', 'true');
    if (options.replyToMessageId) {
      form.append('reply_to_message_id', options.replyToMessageId);
    }
    form.append('file', options.attachmentFile);
    const headers: Record<string, string> = { ...getContextHeaders() };
    if (csrf) headers['X-CSRFToken'] = csrf;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60_000);
    let response: Response;
    try {
      response = await fetch(
        communicationApiUrl(`/conversations/${conversationId}/messages/`),
        { method: 'POST', credentials: 'include', headers, body: form, signal: controller.signal },
      );
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      if (response.status === 401 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('3k-session-expired'));
      }
      throw errorFromBody(body, response.status);
    }
    return response.json();
  }

  return request<MessageItem>(`/conversations/${conversationId}/messages/`, {
    method: 'POST',
    body: JSON.stringify({
      text,
      kurum_id: kurumId,
      process_immediately: true,
      attachment_id: options?.attachmentId,
      reply_to_message_id: options?.replyToMessageId,
    }),
  });
}

export async function sendMessageReaction(
  conversationId: string,
  messageId: string,
  emoji: string,
): Promise<MessageReactionItem | { ok: boolean; removed: boolean }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/conversations/${conversationId}/messages/${messageId}/reactions/`, {
    method: 'POST',
    body: JSON.stringify({ emoji, kurum_id: kurumId }),
  });
}

export async function markConversationRead(conversationId: string): Promise<ConversationListItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<ConversationListItem>(`/conversations/${conversationId}/read/`, {
    method: 'PATCH',
    body: JSON.stringify({ kurum_id: kurumId }),
  });
}

export async function archiveConversation(
  conversationId: string,
  archive = true,
): Promise<ConversationListItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<ConversationListItem>(`/conversations/${conversationId}/archive/`, {
    method: 'PATCH',
    body: JSON.stringify({ kurum_id: kurumId, archive }),
  });
}

export async function resolveConversation(
  conversationId: string,
): Promise<ConversationListItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<ConversationListItem>(`/conversations/${conversationId}/resolve/`, {
    method: 'POST',
    body: JSON.stringify({ kurum_id: kurumId }),
  });
}

// ─── WhatsApp Accounts (multi-account, Faz B) ───

export type WhatsAppAccountScope = 'ALL_SUBES' | 'SELECTED_SUBES';

export interface WhatsAppAccount {
  id: string;
  channel: string;
  name: string;
  phone_number_id: string;
  waba_id: string;
  app_id?: string;
  /** Sırlar okunmaz; yalnız tanımlı olup olmadıkları döner. */
  has_verify_token?: boolean;
  has_app_secret?: boolean;
  display_phone: string;
  is_active: boolean;
  is_default: boolean;
  scope_type: WhatsAppAccountScope;
  department?: CommunicationDepartment | string;
  quota_json?: Record<string, unknown>;
  last_synced_at?: string | null;
  role_ids: number[];
  sube_ids: number[];
  role_names: string[];
  sube_names: string[];
  configured?: boolean;
  has_token?: boolean;
  kurum_id?: number;
  /** Son gönderim hatası (Meta/HTTP); `null` ise hesap sorunsuz. */
  send_error?: WhatsAppAccountSendError | null;
  /** Aynı numara şubelere bağlandığında döner. */
  reused?: boolean;
  added_sube_ids?: number[];
  copied_bindings?: number;
  created_at: string;
  updated_at: string;
}

export interface WhatsAppAccountSendError {
  error: string;
  at: string;
}

export interface WhatsAppAccountWritePayload {
  name?: string;
  phone_number_id?: string;
  waba_id?: string;
  app_id?: string;
  access_token?: string;
  app_secret?: string;
  webhook_verify_token?: string;
  display_phone?: string;
  is_active?: boolean;
  is_default?: boolean;
  scope_type?: WhatsAppAccountScope;
  department?: CommunicationDepartment | string;
  quota_json?: Record<string, unknown>;
  role_ids?: number[];
  sube_ids?: number[];
  same_meta_account?: boolean;
  source_account_id?: string;
  reuse_existing_number?: boolean;
  copy_bindings?: boolean;
}

export async function fetchWhatsAppAccounts(params?: {
  accessible?: boolean;
  activeOnly?: boolean;
}): Promise<{ accounts: WhatsAppAccount[]; total: number }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  if (params?.accessible) search.set('accessible', '1');
  if (params?.activeOnly) search.set('active', '1');
  const qs = search.toString();
  return request(`/accounts/${qs ? `?${qs}` : ''}`);
}

export async function fetchAccessibleWhatsAppAccounts(): Promise<{
  accounts: WhatsAppAccount[];
  default_account_id: string | null;
  total: number;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request(`/accounts/accessible/${qs}`);
}

export async function createWhatsAppAccount(
  data: WhatsAppAccountWritePayload,
): Promise<WhatsAppAccount> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/accounts/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function updateWhatsAppAccount(
  id: string,
  data: WhatsAppAccountWritePayload,
): Promise<WhatsAppAccount> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/accounts/${id}/`, {
    method: 'PUT',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function deleteWhatsAppAccount(
  id: string,
  opts?: { permanent?: boolean; force?: boolean },
): Promise<{
  success: boolean;
  id: string;
  deleted?: boolean;
  deactivated?: boolean;
  already_inactive?: boolean;
  dependencies?: WhatsAppAccountDependencies;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  if (opts?.permanent) search.set('permanent', '1');
  if (opts?.force) search.set('force', '1');
  const qs = search.toString();
  return request(`/accounts/${id}/${qs ? `?${qs}` : ''}`, { method: 'DELETE' });
}

export async function testWhatsAppAccount(
  id: string,
): Promise<{ success: boolean; message?: string }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/accounts/${id}/test/`, {
    method: 'POST',
    body: JSON.stringify({ kurum_id: kurumId }),
  });
}

export async function syncWhatsAppAccountTemplates(id: string): Promise<{
  success: boolean;
  templates?: MetaWhatsAppTemplate[];
  upserted?: number;
  reverted?: number;
  accounts_synced?: number;
  shared_waba_account_ids?: string[];
  error?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/accounts/${id}/sync-templates/`, {
    method: 'POST',
    body: JSON.stringify({ kurum_id: kurumId }),
  });
}

// ─── WhatsApp Meta Templates (local lifecycle) ───

export type MetaTemplateStatus =
  | 'DRAFT'
  | 'SUBMITTED'
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'PAUSED'
  | 'DISABLED';

export type MetaTemplateCategory = 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';

/** Şablonun hangi ekranlarda seçilebileceği */
export type MetaTemplateUsage = 'ALL' | 'SYSTEM' | 'PERSONAL' | 'CAMPAIGN';

export const META_TEMPLATE_USAGE_LABELS: Record<MetaTemplateUsage, string> = {
  ALL: 'Her yerde',
  SYSTEM: 'Otomatik bildirimler',
  PERSONAL: 'Sohbet — kişisel mesaj',
  CAMPAIGN: 'Toplu duyuru',
};

export interface MetaTemplateHeader {
  type?: 'NONE' | 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | string;
  text?: string;
  example_handle?: string;
  media_handle?: string;
}

export interface MetaTemplateButton {
  type: 'QUICK_REPLY' | 'URL' | 'PHONE_NUMBER' | 'PHONE' | 'OTP' | string;
  text?: string;
  url?: string;
  phone_number?: string;
  phone?: string;
  otp_type?: string;
}

export interface WhatsAppMetaTemplateItem {
  id: string;
  channel_config: string;
  channel_config_name?: string;
  /** Hesabın WABA ID’si — aynı WABA’daki şablonları birleştirmek için */
  waba_id?: string;
  name: string;
  language: string;
  meta_category: MetaTemplateCategory | string;
  meta_category_label?: string;
  status: MetaTemplateStatus | string;
  status_label?: string;
  meta_template_id?: string;
  usage_scope?: MetaTemplateUsage | string;
  usage_scope_label?: string;
  campaign_audience?: string;
  campaign_audience_label?: string;
  campaign_family?: string;
  campaign_family_label?: string;
  campaign_media?: string;
  campaign_media_label?: string;
  campaign_eligible?: boolean;
  /** Gövdedeki değişken adları, gönderim ekranında doldurulur */
  variables?: string[];
  /** Sohbet bağlamıyla çözülmüş önizleme (yalnızca sohbet şablon listesinde) */
  preview?: string;
  body_named: string;
  header_json?: MetaTemplateHeader;
  footer_text?: string;
  buttons_json?: MetaTemplateButton[];
  components_json?: unknown[];
  variable_map_json?: Record<string, string>;
  /** Yalnızca Meta onayına giden örnek değerler ({{mesaj}} vb.) */
  example_values_json?: Record<string, string>;
  rejected_reason?: string;
  rejected_detail?: string;
  last_submitted_at?: string | null;
  approved_at?: string | null;
  usage_count?: number;
  /** Bağlı uygulama şablonu (varsa) */
  app_template_id?: string;
  app_template_name?: string;
  system_usages?: Array<{
    module: string;
    role: string;
    label: string;
    is_active: boolean;
    event_key?: string;
  }>;
  is_system_active?: boolean;
  template_group?: string;
  template_group_label?: string;
  created_at?: string;
  updated_at?: string;
}

export async function fetchLocalMetaTemplates(params?: {
  account_id?: string;
  status?: string;
  meta_category?: string;
  language?: string;
  search?: string;
  approved_only?: boolean;
  usage?: MetaTemplateUsage;
  usage_exact?: boolean;
  template_group?: string;
  include_shared_waba?: boolean;
  dedupe?: boolean;
}): Promise<{
  templates: WhatsAppMetaTemplateItem[];
  total: number;
  shared_waba_account_ids?: string[];
  shared_waba_account_count?: number;
}> {
  const qs = new URLSearchParams();
  if (params?.account_id) qs.set('account_id', params.account_id);
  if (params?.status) qs.set('status', params.status);
  if (params?.meta_category) qs.set('meta_category', params.meta_category);
  if (params?.language) qs.set('language', params.language);
  if (params?.search) qs.set('search', params.search);
  if (params?.approved_only) qs.set('approved_only', '1');
  if (params?.usage) qs.set('usage', params.usage);
  if (params?.usage_exact) qs.set('usage_exact', '1');
  if (params?.template_group) qs.set('template_group', params.template_group);
  if (params?.include_shared_waba === false) qs.set('include_shared_waba', '0');
  if (params?.dedupe === false) qs.set('dedupe', '0');
  const suffix = qs.toString() ? `?${qs}` : '';
  return request(`/meta-templates/${suffix}`);
}

/** Sohbette kullanılabilecek Meta onaylı kişisel şablonlar + pencere durumu */
export async function fetchConversationTemplates(
  conversationId: string,
): Promise<{
  templates: WhatsAppMetaTemplateItem[];
  session: ConversationSessionInfo;
  context: Record<string, string>;
  preferred_audience?: 'veli' | 'ogrenci' | null;
  /** Örn. sohbet_kocluk_veli — birim + alıcıya göre */
  preferred_template_name?: string | null;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request(`/conversations/${conversationId}/template-messages/${qs}`);
}

export async function sendConversationTemplate(
  conversationId: string,
  templateId: string,
  variables: Record<string, string>,
  replyToMessageId?: string | null,
): Promise<MessageItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/conversations/${conversationId}/template-messages/`, {
    method: 'POST',
    body: JSON.stringify({
      template_id: templateId,
      variables,
      kurum_id: kurumId,
      reply_to_message_id: replyToMessageId || undefined,
    }),
  });
}

export async function createLocalMetaTemplate(data: {
  channel_config_id: string;
  name: string;
  language?: string;
  meta_category?: string;
  usage_scope?: MetaTemplateUsage;
  campaign_audience?: string;
  campaign_family?: string;
  body_named?: string;
  header_json?: MetaTemplateHeader;
  footer_text?: string;
  buttons_json?: MetaTemplateButton[];
  also_create_app_template?: boolean;
  app_template_name?: string;
  app_template_category?: string;
  app_template_audience_scope?: string;
  template_group?: string;
  example_values_json?: Record<string, string>;
}): Promise<WhatsAppMetaTemplateItem & {
  pairing?: { app_template?: MessageTemplateItem; info?: string };
  info?: string;
}> {
  return request('/meta-templates/', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function updateLocalMetaTemplate(
  id: string,
  data: Partial<{
    name: string;
    language: string;
    meta_category: string;
    usage_scope: MetaTemplateUsage;
    campaign_audience?: string;
    campaign_family?: string;
    body_named: string;
    header_json: MetaTemplateHeader;
    footer_text: string;
    buttons_json: MetaTemplateButton[];
    template_group: string;
    example_values_json: Record<string, string>;
  }>,
): Promise<WhatsAppMetaTemplateItem> {
  return request(`/meta-templates/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function deleteLocalMetaTemplate(
  id: string,
  deleteOnMeta = false,
): Promise<{ success: boolean; paired_app_deleted?: number }> {
  const qs = deleteOnMeta ? '?delete_on_meta=1' : '';
  return request(`/meta-templates/${id}/${qs}`, { method: 'DELETE' });
}

export async function bulkDeleteLocalMetaTemplates(
  ids: string[],
  deleteOnMeta = false,
): Promise<{
  deleted: Array<{ id: string; name: string; paired_app_deleted?: number }>;
  blocked: Array<{
    id: string;
    name: string;
    reason: string;
    usages?: Array<{ label?: string; event_key?: string }>;
  }>;
  missing: string[];
  deleted_count: number;
  blocked_count: number;
}> {
  return request("/meta-templates/bulk-delete/", {
    method: "POST",
    body: JSON.stringify({ ids, delete_on_meta: deleteOnMeta }),
  });
}

export async function submitLocalMetaTemplate(id: string): Promise<WhatsAppMetaTemplateItem> {
  return request(`/meta-templates/${id}/submit/`, { method: 'POST', body: '{}' });
}

export async function resubmitLocalMetaTemplate(id: string): Promise<WhatsAppMetaTemplateItem> {
  return request(`/meta-templates/${id}/resubmit/`, { method: 'POST', body: '{}' });
}

export async function refreshLocalMetaTemplateStatus(id: string): Promise<WhatsAppMetaTemplateItem> {
  return request(`/meta-templates/${id}/refresh-status/`, { method: 'POST', body: '{}' });
}

export async function cloneLocalMetaTemplate(
  id: string,
  newName: string,
): Promise<WhatsAppMetaTemplateItem> {
  return request(`/meta-templates/${id}/clone/`, {
    method: 'POST',
    body: JSON.stringify({ new_name: newName }),
  });
}

export async function createAppTemplateFromMeta(
  id: string,
  data?: { name?: string; category?: string; audience_scope?: string },
): Promise<{
  success: boolean;
  info?: string;
  app_template?: MessageTemplateItem;
  meta_template?: WhatsAppMetaTemplateItem;
}> {
  return request(`/meta-templates/${id}/create-app-template/`, {
    method: 'POST',
    body: JSON.stringify(data || {}),
  });
}

export async function importAppTemplatesFromMeta(data?: {
  channel_config_id?: string;
  account_id?: string;
  category?: string;
  audience_scope?: string;
}): Promise<{
  created_count: number;
  skipped_count: number;
  created: Array<{ id: string; name: string; meta_template_id: string }>;
  skipped: Array<{ meta_template_id: string; name: string; reason: string }>;
  info?: string;
}> {
  return request('/meta-templates/import-app-templates/', {
    method: 'POST',
    body: JSON.stringify(data || {}),
  });
}

/** Kampanya CAMPAIGN taslakları: duyuru / hatirlatma / bilgilendirme × veli|öğrenci × medya */
export async function seedDuyuruMetaTemplates(data: {
  channel_config_id: string;
  force?: boolean;
}): Promise<{
  created_count: number;
  updated_count?: number;
  skipped_count: number;
  created: string[];
  updated?: string[];
  skipped: string[];
  errors: string[];
  next_steps?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-duyuru/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

/** Personel sohbet açılış PERSONAL taslakları (birim × veli/öğrenci + QUICK_REPLY) */
export async function seedPersonalChatTemplates(data: {
  channel_config_id: string;
  force?: boolean;
}): Promise<{
  created_count: number;
  updated_count?: number;
  skipped_count: number;
  created: string[];
  updated?: string[];
  skipped: string[];
  errors: string[];
  department?: string;
  next_steps?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-personal-chat/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

/** Ölçme / sınav — veli + öğrenci LMS + Meta taslak ve bildirim bağlama */
export async function seedSinavTemplates(data: {
  channel_config_id: string;
  sube_id?: number | null;
  force?: boolean;
  bind?: boolean;
}): Promise<{
  created_app_count: number;
  updated_app_count: number;
  skipped_app_count: number;
  created_meta_count: number;
  updated_meta_count: number;
  skipped_meta_count: number;
  bound_count: number;
  created_app: string[];
  updated_app: string[];
  created_meta: string[];
  updated_meta: string[];
  bound: string[];
  errors: string[];
  next_steps?: string[];
  event_keys?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-sinav/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

/** Özel ders yoklama/telafi — 6 Meta + LMS taslak ve bildirim bağlama */
export async function seedOzelDersTemplates(data: {
  channel_config_id: string;
  sube_id?: number | null;
  force?: boolean;
  bind?: boolean;
}): Promise<{
  created_app_count: number;
  updated_app_count: number;
  skipped_app_count: number;
  created_meta_count: number;
  updated_meta_count: number;
  skipped_meta_count: number;
  bound_count: number;
  created_app: string[];
  updated_app: string[];
  created_meta: string[];
  updated_meta: string[];
  bound: string[];
  errors: string[];
  next_steps?: string[];
  event_keys?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-ozel-ders/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

/** Kütüphane yoklama — gelmedi/geç/çıkış Meta + LMS + bildirim bağlama */
export async function seedKutuphaneYoklamaTemplates(data: {
  channel_config_id: string;
  sube_id?: number | null;
  force?: boolean;
  bind?: boolean;
}): Promise<{
  created_app_count: number;
  updated_app_count: number;
  skipped_app_count: number;
  created_meta_count: number;
  updated_meta_count: number;
  skipped_meta_count: number;
  bound_count: number;
  created_app: string[];
  updated_app: string[];
  created_meta: string[];
  updated_meta: string[];
  bound: string[];
  errors: string[];
  next_steps?: string[];
  event_keys?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-kutuphane-yoklama/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

/** Sınıf yoklama — gelmedi/geç Meta + LMS + bildirim bağlama */
export async function seedSinifYoklamaTemplates(data: {
  channel_config_id: string;
  sube_id?: number | null;
  force?: boolean;
  bind?: boolean;
}): Promise<{
  created_app_count: number;
  updated_app_count: number;
  skipped_app_count: number;
  created_meta_count: number;
  updated_meta_count: number;
  skipped_meta_count: number;
  bound_count: number;
  created_app: string[];
  updated_app: string[];
  created_meta: string[];
  updated_meta: string[];
  bound: string[];
  errors: string[];
  next_steps?: string[];
  event_keys?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-sinif-yoklama/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

/** Sınıf Programı + Öğretmen Programı — DOCUMENT Meta + LMS + bildirim bağlama */
export async function seedAcademicScheduleTemplates(data: {
  channel_config_id: string;
  sube_id?: number | null;
  force?: boolean;
  bind?: boolean;
}): Promise<{
  created_app_count: number;
  updated_app_count: number;
  skipped_app_count: number;
  created_meta_count: number;
  updated_meta_count: number;
  skipped_meta_count: number;
  bound_count: number;
  created_app: string[];
  updated_app: string[];
  created_meta: string[];
  updated_meta: string[];
  bound: string[];
  errors: string[];
  next_steps?: string[];
  event_keys?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-academic-schedule/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

/** Yeni kayıt sözleşmesi — yönetici PERSONEL Meta + LMS + bildirim bağlama */
export async function seedKayitSozlesmeTemplates(data: {
  channel_config_id: string;
  sube_id?: number | null;
  force?: boolean;
  bind?: boolean;
}): Promise<{
  created_app_count: number;
  updated_app_count: number;
  skipped_app_count: number;
  created_meta_count: number;
  updated_meta_count: number;
  skipped_meta_count: number;
  bound_count: number;
  created_app: string[];
  updated_app: string[];
  created_meta: string[];
  updated_meta: string[];
  bound: string[];
  errors: string[];
  next_steps?: string[];
  event_keys?: string[];
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/meta-templates/seed-kayit-sozlesme/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function uploadMetaTemplateExampleMedia(
  file: File,
  channelConfigId: string,
): Promise<{ success: boolean; example_handle: string }> {
  // Backend Meta sınırları: görsel 5 MB, video 16 MB, PDF 100 MB.
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const maxBytes =
    ext === 'pdf' || file.type === 'application/pdf'
      ? 100 * 1024 * 1024
      : ext === 'png' || ext === 'jpg' || ext === 'jpeg' || file.type.startsWith('image/')
        ? 5 * 1024 * 1024
        : 16 * 1024 * 1024;
  if (file.size === 0) {
    return Promise.reject(new Error('Dosya boş olamaz.'));
  }
  if (file.size > maxBytes) {
    return Promise.reject(
      new Error(`Dosya boyutu ${formatMegabytes(maxBytes)} sınırını aşıyor.`),
    );
  }
  const form = new FormData();
  form.append('file', file);
  form.append('channel_config_id', channelConfigId);
  const csrf = getCsrfToken();
  const headers: Record<string, string> = { ...getContextHeaders() };
  if (csrf) headers['X-CSRFToken'] = csrf;
  const res = await fetch(communicationApiUrl('/meta-templates/example-media/'), {
    method: 'POST',
    body: form,
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Örnek medya yüklenemedi');
  }
  return res.json();
}

// ─── Outbound queue monitoring ───

export interface OutboundQueueItem {
  id: string;
  message_id: string | null;
  conversation_id?: string | null;
  ogrenci_id?: number | null;
  veli_id?: number | null;
  linked_ogrenci_id?: number | null;
  contact_type?: string;
  status: string | null;
  attempt_count: number;
  max_attempts?: number;
  next_attempt_at: string | null;
  last_error: string;
  error_key?: string;
  campaign_id: string | null;
  campaign_title: string;
  channel_config_id: string | null;
  channel_config_name: string;
  contact_phone: string;
  contact_name?: string;
  source_module?: string;
  source_label?: string;
  body_preview: string;
  created_at: string | null;
  updated_at: string | null;
  can_retry?: boolean;
  can_cancel?: boolean;
}

export type OutboundQueueScope = "live" | "archive" | "all";

export interface OutboundQueueResponse {
  items: OutboundQueueItem[];
  total: number;
  page: number;
  page_size: number;
  scope?: OutboundQueueScope;
  live_days?: number;
  status_counts: {
    pending: number;
    sending: number;
    failed: number;
    failed_live?: number;
    failed_archive?: number;
    retrying?: number;
  };
  error_groups?: Array<{ key: string; label: string; short_label?: string; count: number }>;
  source_options?: Array<{ value: string; label: string; count: number }>;
  oldest_wait_minutes?: number | null;
  generated_at?: string;
  refresh_seconds?: number;
}

export async function fetchOutboundQueue(params?: {
  status?: string;
  campaign_id?: string;
  channel_config_id?: string;
  source?: string;
  scope?: OutboundQueueScope;
  q?: string;
  error?: string;
  page?: number;
  page_size?: number;
}): Promise<OutboundQueueResponse> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  if (params?.status) search.set('status', params.status);
  if (params?.campaign_id) search.set('campaign_id', params.campaign_id);
  if (params?.channel_config_id) search.set('channel_config_id', params.channel_config_id);
  if (params?.source) search.set('source', params.source);
  if (params?.scope) search.set('scope', params.scope);
  if (params?.q) search.set('q', params.q);
  if (params?.error) search.set('error', params.error);
  if (params?.page) search.set('page', String(params.page));
  if (params?.page_size) search.set('page_size', String(params.page_size));
  const qs = search.toString();
  return request(`/queue/${qs ? `?${qs}` : ''}`);
}

export async function bulkQueueAction(
  itemIds: string[],
  action: 'retry' | 'cancel',
): Promise<{ success: boolean; action: string; succeeded: number; skipped: number; errors: string[] }> {
  return request('/queue/bulk-action/', {
    method: 'POST',
    body: JSON.stringify({ item_ids: itemIds, action }),
  });
}

export async function archiveOldQueueFailures(days = 14): Promise<{ deleted: number; days: number }> {
  return request('/queue/archive/', {
    method: 'POST',
    body: JSON.stringify({ days }),
  });
}

export async function retryQueueItem(id: string): Promise<{ success: boolean; error?: string }> {
  return request(`/queue/${id}/retry/`, { method: 'POST', body: JSON.stringify({}) });
}

export async function cancelQueueItem(id: string): Promise<{ success: boolean; error?: string }> {
  return request(`/queue/${id}/cancel/`, { method: 'POST', body: JSON.stringify({}) });
}

export async function fetchWhatsAppConfig(): Promise<WhatsAppConfig> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request<WhatsAppConfig>(`/config/whatsapp/${qs}`);
}

export interface MetaWhatsAppTemplate {
  name: string;
  status: string;
  language: string;
  category?: string;
  id?: string;
}

export function inboxPortalDepartment(portal: InboxPortal): string | undefined {
  if (portal === 'muhasebe') return 'ACCOUNTING';
  if (portal === 'coach') return 'COACHING';
  return undefined;
}

export async function openConversationByPhone(
  phone: string,
  options?: {
    ogrenci_id?: number;
    veli_id?: number;
    personel_id?: number;
    channel_config_id?: string;
    department?: string;
  },
): Promise<ConversationListItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<ConversationListItem>('/conversations/open/', {
    method: 'POST',
    body: JSON.stringify({ phone, kurum_id: kurumId, ...options }),
  });
}

export type InboxPortal = 'admin' | 'coach' | 'muhasebe';

export function resolveInboxPortal(pathname: string): InboxPortal {
  if (pathname.startsWith('/muhasebe')) return 'muhasebe';
  if (pathname.startsWith('/coach')) return 'coach';
  return 'admin';
}

export function conversationInboxBase(portal: InboxPortal): string {
  if (portal === 'admin') return '/admin/iletisim/sohbetler';
  if (portal === 'muhasebe') return '/muhasebe/iletisim/sohbetler';
  return '/coach/sohbetler';
}

export interface CommunicationPortalPaths {
  home: string;
  chats: string;
  bulk: string;
  /** Gönderim geçmişi — koçta toplu gönder sayfasının içindeki sekme. */
  history: string;
  campaign: (id: string) => string;
  /** Şablon yönetimi sayfaları — portalda yoksa `null` (bağlantı gizlenir). */
  templates: string | null;
  metaTemplates: string | null;
  notificationTemplates: string | null;
  queue: string | null;
}

/** Portal içi iletişim sayfa yolları — admin linkleri koç/muhasebe kabuğuna sızmasın. */
export function communicationPortalPaths(portal: InboxPortal): CommunicationPortalPaths {
  if (portal === 'muhasebe') {
    return {
      home: '/muhasebe/iletisim/sohbetler',
      chats: '/muhasebe/iletisim/sohbetler',
      templates: '/muhasebe/iletisim/sablonlar',
      metaTemplates: null,
      notificationTemplates: null,
      bulk: '/muhasebe/iletisim/toplu-gonder',
      history: '/muhasebe/iletisim/kampanyalar',
      campaign: (id: string) => `/muhasebe/iletisim/kampanyalar?campaign=${id}`,
      queue: '/muhasebe/iletisim/kampanyalar?view=queue',
    };
  }
  if (portal === 'coach') {
    // Koçta şablon/meta şablon yönetimi yok; kampanya detayı toplu gönder altında.
    return {
      home: '/coach/dashboard',
      chats: '/coach/sohbetler',
      templates: null,
      metaTemplates: null,
      notificationTemplates: '/coach/iletisim/bildirim-sablonlari',
      bulk: '/coach/toplu-gonder',
      history: '/coach/toplu-gonder/gecmis',
      campaign: (id: string) => `/coach/toplu-gonder/gecmis?campaign=${id}`,
      queue: null,
    };
  }
  return {
    home: '/admin/iletisim/kampanyalar?view=overview',
    chats: '/admin/iletisim/sohbetler',
    templates: '/admin/iletisim/sablonlar?tab=app',
    metaTemplates: '/admin/iletisim/sablonlar?tab=meta',
    notificationTemplates: '/admin/iletisim/sablonlar?tab=auto',
    bulk: '/admin/iletisim/toplu-gonder',
    history: '/admin/iletisim/kampanyalar',
    campaign: (id: string) => `/admin/iletisim/kampanyalar?campaign=${id}`,
    queue: '/admin/iletisim/kampanyalar?view=queue',
  };
}

export function conversationInboxPath(
  conversationId: string,
  portal: boolean | InboxPortal = false,
): string {
  const resolved: InboxPortal =
    portal === true ? 'admin' : portal === false ? 'coach' : portal;
  return `${conversationInboxBase(resolved)}?conversation=${conversationId}`;
}

const INBOX_PATH_RE =
  /\/(admin\/iletisim\/(sohbetler|mesajlar)|coach\/(sohbetler|mesajlar)|muhasebe\/iletisim\/(sohbetler|mesajlar))/;

export function extractConversationIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url, 'http://local');
    return parsed.searchParams.get('conversation');
  } catch {
    const match = url.match(/[?&]conversation=([^&]+)/);
    return match?.[1] ? decodeURIComponent(match[1]) : null;
  }
}

/** Bildirimdeki admin/koç/eski mesajlar yolunu o anki portalın sohbetler sayfasına çevir. */
export function rewriteConversationInboxUrl(
  url: string | null | undefined,
  portal: InboxPortal,
): string | null {
  if (!url) return null;
  const convId = extractConversationIdFromUrl(url);
  if (!convId) return url;
  // Sohbet bağlantısı hangi portala yazılmış olursa olsun, tıklayanın
  // kendi sohbet ekranında açılsın (muhasebe bildirimi /admin'e düşmesin).
  if (!INBOX_PATH_RE.test(url) && !/[?&]conversation=/.test(url)) return url;
  return conversationInboxPath(convId, portal);
}

export async function sendPaymentReminder(
  taksitId: number,
  options?: { with_pdf?: boolean },
): Promise<{ success: boolean; message_id?: string; detail?: string }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/payment-reminders/send/', {
    method: 'POST',
    body: JSON.stringify({
      kurum_id: kurumId,
      taksit_id: taksitId,
      with_pdf: options?.with_pdf ?? false,
    }),
  });
}

export function formatMessageTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();
  if (isToday) {
    return d.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  }
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' });
}

// ─── Campaign / Bulk Send ───

export type ContactKind = 'ogrenci' | 'anne' | 'baba' | 'vasi';
export type MaliDurumFilter = 'borclu' | 'borcu_yok' | 'geciken';

export interface KalemFilterSpec {
  turu: string;
  id: number;
}

export interface AudienceFilter {
  audience_type?: string;
  sinif_id?: number;
  sube_id?: number;
  coach_id?: number;
  ogrenci_ids?: number[];
  veli_ids?: number[];
  personel_ids?: number[];
  egitim_yili_id?: number;
  template_name?: string;

  // Gelişmiş filtre alanları (Faz B)
  sinif_ids?: number[];
  sinif_seviyesi_ids?: number[];
  alan_ids?: number[];
  coach_ids?: number[];
  school_ids?: number[];
  kalemler?: KalemFilterSpec[];
  giris_turu?: string;
  kayit_turu?: string;
  durum?: string;
  mali_durum?: MaliDurumFilter | '';
  has_phone?: boolean | null;
  contact_kinds?: ContactKind[];
  included_ogrenci_ids?: number[];
  excluded_ogrenci_ids?: number[];
  included_veli_ids?: number[];
  excluded_veli_ids?: number[];
  included_personel_ids?: number[];
  excluded_personel_ids?: number[];
  /** Personel kitlesi: görevlendirme rolleri (boş = tüm personel) */
  rol_ids?: number[];
  q?: string;

  /** Yeni kitle oluşturucu */
  person_types?: AudiencePersonType[];
  tree?: AudienceFilterTree;
  label?: string;
}

export type AudiencePersonType = 'ogrenci' | 'veli' | 'personel';

export interface AudienceFilterNode {
  field: string;
  op?: string;
  value?: unknown;
}

export interface AudienceFilterGroup {
  join?: 'and' | 'or';
  filters: AudienceFilterNode[];
}

export interface AudienceFilterTree {
  join?: 'and' | 'or';
  groups: AudienceFilterGroup[];
}

export interface AudienceCatalogOption {
  value: string | number;
  label: string;
}

export interface AudienceCatalogField {
  key: string;
  label: string;
  category: string;
  category_label: string;
  person_types: AudiencePersonType[];
  input: 'multi' | 'select';
  options: AudienceCatalogOption[];
}

export interface AudienceQuickStart {
  key: string;
  label: string;
  person_types: AudiencePersonType[];
  add_field?: string;
  /** Kısayolun `add_field` için önceden seçtiği değerler (ör. kütüphane). */
  add_value?: unknown[];
  hint?: string;
}

export interface AudienceCatalog {
  person_types: Array<{ key: AudiencePersonType; label: string }>;
  fields: AudienceCatalogField[];
  quick_starts: AudienceQuickStart[];
  coach_scoped: boolean;
}

export interface AudienceQueryPreview {
  total_recipients: number;
  matched_count: number;
  ogrenci_count: number;
  veli_count: number;
  personel_count: number;
  deliverable_count: number;
  unsuitable_count: number;
  invalid_phones?: number;
  estimated_messages?: number;
  /** Aynı telefona düşen fazla kayıt sayısı (çok çocuklu veli, personel+veli). */
  merged_count?: number;
  label?: string;
}

export interface AudienceRecipientRow {
  key: string;
  person_type: AudiencePersonType;
  ogrenci_id?: number | null;
  veli_id?: number | null;
  personel_id?: number | null;
  display_name: string;
  class_or_role?: string;
  sube_name?: string;
  coach_name?: string;
  phone?: string;
  e164?: string;
  deliverable: boolean;
  skip_reason?: string;
  /** Aynı numarada birleşen öğrencilerin adları. Tek öğrencide boş. */
  covered_students?: string;
}

export type AudienceDeliverabilityFilter = 'all' | 'deliverable' | 'unsuitable';

export interface AudienceRecipientsPage extends AudienceQueryPreview {
  recipients: AudienceRecipientRow[];
  page: number;
  page_size: number;
  recipients_total: number;
  all_total?: number;
  deliverable_total?: number;
  unsuitable_total?: number;
  deliverability?: AudienceDeliverabilityFilter;
}

export interface SavedAudienceItem {
  id: string;
  name: string;
  description?: string;
  query: AudienceFilter;
  counts?: AudienceQueryPreview;
  created_at?: string;
  updated_at?: string;
}

export async function fetchAudienceCatalog(personTypes?: AudiencePersonType[]): Promise<AudienceCatalog> {
  const search = new URLSearchParams();
  (personTypes || []).forEach((t) => search.append('person_type', t));
  const qs = search.toString();
  return request(`/campaigns/audience/catalog/${qs ? `?${qs}` : ''}`);
}

export async function previewAudienceQuery(query: AudienceFilter): Promise<AudienceQueryPreview> {
  return request('/campaigns/audience/preview/', {
    method: 'POST',
    body: JSON.stringify({ query }),
  });
}

export async function fetchAudienceRecipients(
  query: AudienceFilter,
  options?: { page?: number; pageSize?: number; deliverability?: AudienceDeliverabilityFilter },
): Promise<AudienceRecipientsPage> {
  return request('/campaigns/audience/recipients/', {
    method: 'POST',
    body: JSON.stringify({
      query,
      page: options?.page ?? 1,
      page_size: options?.pageSize ?? 25,
      ...(options?.deliverability ? { deliverability: options.deliverability } : {}),
    }),
  });
}

export async function searchAudiencePeople(
  q: string,
  options?: { kinds?: AudiencePersonType[]; includePersonel?: boolean },
): Promise<{ results: BulkRecipientHit[]; groups?: BulkRecipientGroup[]; query: string }> {
  const search = new URLSearchParams();
  search.set('q', q);
  (options?.kinds || []).forEach((k) => search.append('kind', k));
  if (options?.includePersonel === false) search.set('include_personel', '0');
  return request(`/campaigns/audience/search/?${search.toString()}`);
}

export async function fetchSavedAudiences(): Promise<{ items: SavedAudienceItem[]; total: number }> {
  return request('/campaigns/saved-audiences/');
}

export async function createSavedAudience(data: {
  name: string;
  query: AudienceFilter;
  description?: string;
}): Promise<SavedAudienceItem> {
  return request('/campaigns/saved-audiences/', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export async function deleteSavedAudience(id: string): Promise<void> {
  await request(`/campaigns/saved-audiences/${id}/`, { method: 'DELETE' });
}

export interface CampaignPreviewRecipient {
  e164: string;
  recipient_type: string;
  ogrenci_id?: number | null;
  veli_id?: number | null;
  personel_id?: number | null;
  display_name?: string;
}

export interface CampaignPreviewStats {
  total_recipients: number;
  ogrenci_count: number;
  veli_count: number;
  personel_count?: number;
  estimated_messages: number;
  invalid_phones: number;
  attachment_count?: number;
  estimated_cost_usd?: string;
  ai_used?: boolean;
  recipients?: CampaignPreviewRecipient[];
  recipients_total?: number;
  page?: number;
  page_size?: number;
}

export interface BulkRecipientHit {
  kind: 'ogrenci' | 'veli' | 'personel';
  id: number;
  label: string;
  meta?: string;
  phone?: string;
  sinif?: string;
  ad?: string;
  soyad?: string;
  ogrenci_id?: number;
  ogrenci_name?: string;
  veli_turu_display?: string;
  /** "Öğrenci" / "Anne" / "Baba" / "Personel" — grup içinde satırı ayırt eder. */
  role?: string;
  /** Aynı aileye ait satırlar aynı anahtarı taşır (ör. `ogrenci:12`). */
  group_key?: string;
  /** false ise satır aramaya değil, aile genişletmesine takılmıştır. */
  matched?: boolean;
}

/** Arama sonuçlarının aile (öğrenci + velileri) bazında gruplanmış hâli. */
export interface BulkRecipientGroup {
  key: string;
  kind: 'aile' | 'personel';
  label: string;
  meta?: string;
  items: BulkRecipientHit[];
}

export async function searchBulkRecipients(
  q: string,
  options?: { includePersonel?: boolean },
): Promise<{ results: BulkRecipientHit[]; counts?: Record<string, number> }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  search.set('q', q);
  if (kurumId) search.set('kurum_id', kurumId);
  if (options?.includePersonel === false) search.set('include_personel', '0');
  return request(`/recipients/search/?${search.toString()}`);
}

export interface MessageTemplateItem {
  id: string;
  category: string;
  audience_scope?: string;
  category_label?: string;
  name: string;
  body: string;
  header_json?: MetaTemplateHeader;
  footer_text?: string;
  variables_json?: string[];
  attachment_ids_json?: string[];
  is_active: boolean;
  usage_count: number;
  stats_sent: number;
  stats_read: number;
  stats_failed: number;
  avg_read_seconds: number;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
  system_usages?: Array<{
    module: string;
    role: string;
    label: string;
    is_active: boolean;
    event_key?: string;
  }>;
  is_system_active?: boolean;
  odev_pdf_role?: string | null;
  /** Meta karşılığı — 24 saatlik pencere kapalıyken bu şablon kullanılır */
  meta_template?: string | null;
  meta_template_name?: string;
  meta_template_status?: string;
  template_group?: string;
  template_group_label?: string;
}

export interface CampaignAttachmentItem {
  id: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  url?: string;
}

export interface CampaignAnalytics {
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  replied: number;
  delivery_rate: number;
  read_rate: number;
  fail_rate: number;
  reply_rate: number;
}

export interface StatusEventItem {
  status: string;
  occurred_at: string | null;
}

export interface CampaignDelivery {
  id: string;
  contact_name: string;
  phone: string;
  contact_type: string;
  ogrenci_id?: number | null;
  student_name?: string;
  status: string;
  failed_reason: string;
  failed_reason_short?: string;
  sent_at: string | null;
  delivered_at?: string | null;
  read_at?: string | null;
  /** Kuyruktaki bir sonraki deneme (bekleyen alıcılar için) */
  next_attempt_at?: string | null;
  attempt_count?: number;
  /** "Kuyrukta, sırası bekleniyor" gibi bekleme açıklaması */
  queue_note?: string;
  /** Webhook durum olayları (kronolojik) */
  status_events?: StatusEventItem[];
}

export interface CampaignQueueStatus {
  pending: number;
  sending: number;
  waiting: number;
  queue_items: number;
  next_attempt_at: string | null;
  last_error: string;
}

/** Liste satırlarında `recipient_filter_json` yerine gelen kısa kitle özeti. */
export interface CampaignAudienceSummary {
  audience_type?: string;
  person_types?: AudiencePersonType[] | string[];
  included_count?: number;
  excluded_count?: number;
  has_filters?: boolean;
  sube_id?: number | null;
}

export type CampaignStatus =
  | 'DRAFT'
  | 'CONFIRMED'
  | 'QUEUED'
  | 'PROCESSING'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'CANCELLED'
  | 'FAILED';

export const CAMPAIGN_STATUSES: CampaignStatus[] = [
  'DRAFT',
  'CONFIRMED',
  'QUEUED',
  'PROCESSING',
  'COMPLETED',
  'PARTIAL',
  'CANCELLED',
  'FAILED',
];

/** Kuyruğa alma / gönderme hâlâ sürüyor mu? (yoklama bu durumlarda yapılır) */
export const CAMPAIGN_ACTIVE_STATUSES: string[] = ['CONFIRMED', 'QUEUED', 'PROCESSING'];

export function isCampaignActive(status: string | null | undefined): boolean {
  return !!status && CAMPAIGN_ACTIVE_STATUSES.includes(status);
}

const STATS_LIVE_MS = 48 * 60 * 60 * 1000;

/** Sayaçlar hâlâ değişebilir: kuyruk sürüyor ya da teslim/okunma bildirimi gelebilir. */
export function campaignStatsLive(c: {
  status?: string | null;
  created_at?: string | null;
  total_recipients?: number;
  sent_count?: number;
  failed_count?: number;
} | null | undefined): boolean {
  if (!c?.status || c.status === 'CANCELLED' || c.status === 'DRAFT') return false;
  if (isCampaignActive(c.status)) return true;
  const pending = Math.max(0, (c.total_recipients || 0) - (c.sent_count || 0) - (c.failed_count || 0));
  if (pending > 0) return true;
  if (!c.created_at) return false;
  const age = Date.now() - new Date(c.created_at).getTime();
  return age >= 0 && age < STATS_LIVE_MS;
}

export interface CampaignItem {
  id: string;
  title: string;
  channel: string;
  status: string;
  total_recipients: number;
  /** Kuyruğa yazılmış alıcı sayısı (CONFIRMED sırasında ilerleme). */
  materialized_count?: number;
  sent_count: number;
  delivered_count: number;
  read_count: number;
  failed_count: number;
  replied_count?: number;
  delivery_rate?: number;
  read_rate?: number;
  channel_config_id?: string | null;
  channel_config_name?: string;
  created_by?: number | null;
  created_by_name?: string;
  created_at: string;
  updated_at: string;
  body_template?: string;
  /** Yalnız detayda döner; liste satırlarında `audience_summary` kullanılır. */
  recipient_filter_json?: AudienceFilter;
  audience_summary?: CampaignAudienceSummary;
  preview_stats_json?: CampaignPreviewStats;
  retried_count?: number;
  analytics?: CampaignAnalytics;
  scheduled_at?: string | null;
  estimated_cost_usd?: string;
  /** Kuyruğa alma başarısız olduysa (status FAILED) hata metni. */
  materialize_error?: string | null;
  cancel_requested_at?: string | null;
  deliveries_archived_at?: string | null;
  /** Detayda: teslimat satırları arşivden mi geliyor? */
  deliveries_archived?: boolean;
  /** Kullanıcı oluşturan ya da yönetici → iptal/yeniden dene/kuyruk işle yapabilir. */
  can_manage?: boolean;
  /** Detayda yalnız ilk sayfa (varsayılan 50); devamı `fetchCampaignDeliveries`. */
  deliveries?: CampaignDelivery[];
  deliveries_total?: number;
  deliveries_limit?: number;
  /** Gönderimde kullanılan Meta şablonu */
  template_name?: string;
  template_language?: string;
  /** Şablon değişkenlerine girilen değerler ({{mesaj}} vb.) */
  template_context?: Record<string, string>;
  /** Alıcıya giden gerçek metin — {{...}} çözülmüş hâli */
  resolved_body?: string;
  queue_status?: CampaignQueueStatus;
}

export async function createCampaign(data: {
  title?: string;
  body?: string;
  template_name?: string;
  template_language?: string;
  audience_filter: AudienceFilter;
  attachment_ids?: string[];
  template_id?: string;
  scheduled_at?: string;
  send_options?: Record<string, unknown>;
  save_as_template?: boolean;
  template_category?: string;
  draft_only?: boolean;
  channel_config_id?: string;
  /**
   * İstemci üretimi tekillik anahtarı (≤64). Aynı anahtarla tekrar istek
   * gelirse sunucu yeni kampanya açmaz, mevcut kaydı `idempotent_replay: true`
   * ile döner (ağ hatası sonrası tekrar denemede çift gönderim olmasın).
   */
  client_token?: string;
}): Promise<CampaignCreateResult> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<CampaignCreateResult>('/campaigns/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
    timeoutMs: CAMPAIGN_MUTATION_TIMEOUT_MS,
  });
}

export interface CampaignCreateResult extends CampaignItem {
  idempotent_replay?: boolean;
}

/** `crypto.randomUUID` yoksa (eski WebView) rastgele 32 hex üret. */
export function newCampaignClientToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < 16; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface CampaignListParams {
  /** ≤100; verilmezse sunucu 100 döner. */
  limit?: number;
  offset?: number;
  /** Tek durum ya da liste — virgülle birleştirilir. */
  status?: string | string[];
  /** YYYY-MM-DD */
  date_from?: string;
  date_to?: string;
  channel_config_id?: string;
  created_by?: number | string;
  /** Başlıkta arama */
  q?: string;
  /** Yalnızca zamanlanmış (scheduled_at dolu ve bekleyen) kampanyalar */
  scheduled?: boolean;
}

export interface CampaignSummary {
  total_campaigns: number;
  total_recipients: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  replied: number;
  delivery_rate: number;
  read_rate: number;
  fail_rate: number;
  issue_campaigns: number;
  live_campaigns: number;
}

export interface CampaignCreatorOption {
  id: number;
  name: string;
}

export interface CampaignListResponse {
  campaigns: CampaignItem[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  summary?: CampaignSummary;
  creators?: CampaignCreatorOption[];
}

export async function fetchCampaigns(params?: CampaignListParams): Promise<CampaignListResponse> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  if (params?.limit != null) search.set('limit', String(Math.min(100, Math.max(1, params.limit))));
  if (params?.offset) search.set('offset', String(params.offset));
  const status = Array.isArray(params?.status) ? params?.status.join(',') : params?.status;
  if (status) search.set('status', status);
  if (params?.date_from) search.set('date_from', params.date_from);
  if (params?.date_to) search.set('date_to', params.date_to);
  if (params?.channel_config_id) search.set('channel_config_id', params.channel_config_id);
  if (params?.created_by != null && params.created_by !== '') {
    search.set('created_by', String(params.created_by));
  }
  if (params?.q?.trim()) search.set('q', params.q.trim());
  if (params?.scheduled) search.set('scheduled', '1');
  const qs = search.toString();
  const res = await request<Partial<CampaignListResponse>>(`/campaigns/${qs ? `?${qs}` : ''}`);
  const campaigns = res.campaigns || [];
  return {
    campaigns,
    total: res.total ?? campaigns.length,
    limit: res.limit ?? params?.limit ?? campaigns.length,
    offset: res.offset ?? params?.offset ?? 0,
    has_more: res.has_more ?? false,
    summary: res.summary,
    creators: res.creators,
  };
}

/** Filtrelenmiş kampanya alıcılarını CSV veya Excel olarak indirir. */
export async function downloadCampaignDeliveriesExport(
  campaignId: string,
  params: { format: 'csv' | 'xlsx'; status?: string; q?: string },
): Promise<void> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  search.set('file_format', params.format);
  if (kurumId) search.set('kurum_id', kurumId);
  if (params.status) search.set('status', params.status);
  if (params.q?.trim()) search.set('q', params.q.trim());
  const url = communicationApiUrl(`/campaigns/${campaignId}/deliveries/export/?${search.toString()}`);
  const res = await fetch(url, {
    method: 'GET',
    credentials: 'include',
    headers: getContextHeaders(),
  });
  if (!res.ok) {
    let detail = 'Dışa aktarma başarısız.';
    let body: unknown = null;
    try {
      body = await res.json();
      if (body && typeof body === 'object' && 'error' in body && (body as { error?: unknown }).error) {
        detail = String((body as { error?: unknown }).error);
      }
    } catch {
      /* non-json */
    }
    if (isSessionExpiredResponse(res.status, body)) notifySessionExpired();
    throw new Error(detail);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const match = cd.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || `alicilar.${params.format}`;
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export interface OutboundMessageItem {
  id: string;
  conversation_id: string | null;
  contact_name: string;
  phone: string;
  contact_type: string;
  ogrenci_id: number | null;
  student_name: string;
  channel_config_id: string | null;
  channel_config_name: string;
  department: string;
  source_module: string;
  source_ref_id: string;
  message_type: string;
  body: string;
  status: string;
  failed_reason: string;
  failed_reason_short: string;
  sender_name: string;
  provider_message_id: string;
  created_at: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  attempt_count: number;
  next_attempt_at: string | null;
  status_events: StatusEventItem[];
}

export interface OutboundMessagesSummary {
  total: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  pending: number;
  delivery_rate: number;
  read_rate: number;
  fail_rate: number;
}

export interface OutboundModuleFacet {
  key: string;
  count: number;
}

export interface OutboundMessagesParams {
  limit?: number;
  offset?: number;
  status?: string | string[];
  source_module?: string;
  channel_config_id?: string;
  date_from?: string;
  date_to?: string;
  q?: string;
}

export interface OutboundMessagesResponse {
  messages: OutboundMessageItem[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  summary: OutboundMessagesSummary;
  source_modules: OutboundModuleFacet[];
}

export async function fetchOutboundMessages(
  params?: OutboundMessagesParams,
): Promise<OutboundMessagesResponse> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  if (params?.limit != null) search.set('limit', String(Math.min(100, Math.max(1, params.limit))));
  if (params?.offset) search.set('offset', String(params.offset));
  const status = Array.isArray(params?.status) ? params.status.join(',') : params?.status;
  if (status) search.set('status', status);
  if (params?.source_module) search.set('source_module', params.source_module);
  if (params?.channel_config_id) search.set('channel_config_id', params.channel_config_id);
  if (params?.date_from) search.set('date_from', params.date_from);
  if (params?.date_to) search.set('date_to', params.date_to);
  if (params?.q?.trim()) search.set('q', params.q.trim());
  const qs = search.toString();
  const res = await request<Partial<OutboundMessagesResponse>>(
    `/outbound-messages/${qs ? `?${qs}` : ''}`,
  );
  const messages = res.messages || [];
  return {
    messages,
    total: res.total ?? messages.length,
    limit: res.limit ?? params?.limit ?? messages.length,
    offset: res.offset ?? params?.offset ?? 0,
    has_more: res.has_more ?? false,
    summary: res.summary ?? {
      total: res.total ?? messages.length,
      sent: 0,
      delivered: 0,
      read: 0,
      failed: 0,
      pending: 0,
      delivery_rate: 0,
      read_rate: 0,
      fail_rate: 0,
    },
    source_modules: res.source_modules || [],
  };
}

export async function fetchCampaign(campaignId: string): Promise<CampaignItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request(`/campaigns/${campaignId}/${qs}`);
}

export interface CampaignDeliveriesParams {
  limit?: number;
  offset?: number;
  /** PENDING, SENT, DELIVERED, READ, FAILED, CANCELLED (virgüllü liste olabilir) */
  status?: string | string[];
  /** Ad / telefon araması */
  q?: string;
}

export interface CampaignDeliveriesResponse {
  deliveries: CampaignDelivery[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
  /** Satırlar arşiv tablosundan geliyor (kampanya eski). */
  archived: boolean;
}

/** Kampanya teslimat satırları — sayfalı, durum ve arama filtreli. */
export async function fetchCampaignDeliveries(
  campaignId: string,
  params?: CampaignDeliveriesParams,
): Promise<CampaignDeliveriesResponse> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const search = new URLSearchParams();
  if (kurumId) search.set('kurum_id', kurumId);
  if (params?.limit != null) search.set('limit', String(params.limit));
  if (params?.offset) search.set('offset', String(params.offset));
  const status = Array.isArray(params?.status) ? params?.status.join(',') : params?.status;
  if (status) search.set('status', status);
  if (params?.q?.trim()) search.set('q', params.q.trim());
  const qs = search.toString();
  const res = await request<Partial<CampaignDeliveriesResponse>>(
    `/campaigns/${campaignId}/deliveries/${qs ? `?${qs}` : ''}`,
  );
  const deliveries = res.deliveries || [];
  return {
    deliveries,
    total: res.total ?? deliveries.length,
    limit: res.limit ?? params?.limit ?? deliveries.length,
    offset: res.offset ?? params?.offset ?? 0,
    has_more: res.has_more ?? false,
    archived: !!res.archived,
  };
}

export async function retryFailedCampaign(
  campaignId: string,
  messageIds?: string[],
): Promise<CampaignItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<CampaignItem>(`/campaigns/${campaignId}/retry-failed/`, {
    method: 'POST',
    body: JSON.stringify({
      kurum_id: kurumId,
      ...(messageIds?.length ? { message_ids: messageIds } : {}),
    }),
  });
}

/** Kampanyanın bekleyen mesajlarını hemen işlemeye başlar (cron beklemeden). */
export async function processCampaignQueue(campaignId: string): Promise<CampaignItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<CampaignItem>(`/campaigns/${campaignId}/process-queue/`, {
    method: 'POST',
    body: JSON.stringify({ kurum_id: kurumId }),
    timeoutMs: CAMPAIGN_MUTATION_TIMEOUT_MS,
  });
}

export async function cancelCampaign(campaignId: string): Promise<CampaignItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<CampaignItem>(`/campaigns/${campaignId}/cancel/`, {
    method: 'POST',
    body: JSON.stringify({ kurum_id: kurumId }),
  });
}

export const CAMPAIGN_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Taslak',
  CONFIRMED: 'Kuyruğa alınıyor',
  QUEUED: 'Kuyrukta',
  PROCESSING: 'İşleniyor',
  COMPLETED: 'Tamamlandı',
  PARTIAL: 'Kısmi',
  CANCELLED: 'İptal',
  FAILED: 'Başarısız',
};

/** `comm-status-badge` renk sınıfı — kampanya durumları için ortak eşleme. */
export function campaignStatusBadgeClass(status: string | null | undefined): string {
  const map: Record<string, string> = {
    DRAFT: 'draft',
    CONFIRMED: 'confirmed',
    QUEUED: 'queued',
    PROCESSING: 'processing',
    COMPLETED: 'completed',
    PARTIAL: 'partial',
    CANCELLED: 'cancelled',
    FAILED: 'failed',
  };
  return map[status || ''] || 'draft';
}

/** `comm-status-badge` renk sınıfı — teslimat / kuyruk mesaj durumları. */
export function messageStatusBadgeClass(status: string | null | undefined): string {
  if (status === 'READ' || status === 'DELIVERED') return 'completed';
  if (status === 'SENT') return 'confirmed';
  if (status === 'FAILED') return 'failed';
  if (status === 'CANCELLED') return 'cancelled';
  if (status === 'SENDING') return 'processing';
  return 'draft';
}

/** Liste satırındaki `audience_summary` için kısa Türkçe açıklama. */
export function describeAudienceSummary(summary?: CampaignAudienceSummary | null): string {
  if (!summary) return 'Kitle';
  const types = (summary.person_types || []).map((t) => {
    if (t === 'ogrenci') return 'öğrenciler';
    if (t === 'veli') return 'veliler';
    if (t === 'personel') return 'personeller';
    return String(t);
  });
  const included = summary.included_count || 0;
  const excluded = summary.excluded_count || 0;
  if (!types.length && included) return `${included} seçilen kişi`;
  const who = types.join(' + ') || 'kişiler';
  let text = summary.has_filters ? `Seçilen ${who}` : `Tüm ${who}`;
  if (included) text += ` + ${included} kişi`;
  if (excluded) text += ` (${excluded} hariç)`;
  return text;
}

export const CONTACT_KIND_LABELS: Record<ContactKind, string> = {
  ogrenci: 'Öğrenci',
  anne: 'Anne',
  baba: 'Baba',
  vasi: 'Vasi',
};

/** Hesap seçici / etiketleri için okunabilir isim. */
export function accountLabel(account: WhatsAppAccount): string {
  const base = account.name || account.display_phone || account.phone_number_id || 'WhatsApp Hesabı';
  return account.is_default ? `${base} (Varsayılan)` : base;
}

export interface TemplateCategoryItem {
  id: string;
  slug: string;
  label: string;
  audience_scope: string;
  sort_order: number;
  is_active: boolean;
  template_count?: number;
  created_at: string;
  updated_at: string;
}

export function categoryLabelMap(categories: TemplateCategoryItem[]): Record<string, string> {
  return Object.fromEntries(categories.map((c) => [c.slug, c.label]));
}

export const TEMPLATE_AUDIENCE_LABELS: Record<string, string> = {
  genel: 'Genel',
  admin: 'Admin / İletişim',
  coach: 'Koç',
  muhasebe: 'Muhasebe',
};

export async function fetchTemplateCategories(
  activeOnly = false,
  allScopes = false,
): Promise<{ categories: TemplateCategoryItem[]; total: number }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const params = new URLSearchParams();
  if (kurumId) params.set('kurum_id', kurumId);
  if (activeOnly) params.set('active_only', 'true');
  if (allScopes) params.set('all_scopes', 'true');
  const qs = params.toString() ? `?${params}` : '';
  return request(`/template-categories/${qs}`);
}

export async function createTemplateCategory(
  label: string,
  audienceScope = 'genel',
): Promise<TemplateCategoryItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/template-categories/', {
    method: 'POST',
    body: JSON.stringify({ label, audience_scope: audienceScope, kurum_id: kurumId }),
  });
}

export async function updateTemplateCategory(
  id: string,
  data: Partial<{ label: string; sort_order: number; is_active: boolean }>,
): Promise<TemplateCategoryItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/template-categories/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function deleteTemplateCategory(id: string): Promise<void> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  await request(`/template-categories/${id}/?kurum_id=${kurumId}`, { method: 'DELETE' });
}

export async function fetchTemplates(
  category?: string,
  audienceScope?: string,
): Promise<{ templates: MessageTemplateItem[]; total: number }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const params = new URLSearchParams();
  if (kurumId) params.set('kurum_id', kurumId);
  if (category) params.set('category', category);
  if (audienceScope) params.set('audience_scope', audienceScope);
  const qs = params.toString() ? `?${params}` : '';
  return request(`/templates/${qs}`);
}

// ─── Merkezi bildirim şablon eşlemesi ───

export type NotificationSendMode = 'AUTO' | 'META_ONLY' | 'FREEFORM_ONLY' | 'DISABLED';

export interface NotificationBindingRow {
  id: string;
  sube_id: number | null;
  channel_config_id: string | null;
  meta_template_id: string | null;
  meta_template_name: string;
  message_template_id: string | null;
  message_template_name: string;
  send_mode: NotificationSendMode;
  is_active: boolean;
}

export interface NotificationResolvedInfo {
  source: string;
  source_label: string;
  send_mode: NotificationSendMode;
  meta_template_id: string | null;
  meta_template_name: string;
  meta_template_status: string;
  message_template_name: string;
  body: string;
  meta_template_body?: string;
  display_body?: string;
  warnings: string[];
}

export interface NotificationEventSlot {
  recipient_type: 'VELI' | 'OGRENCI' | 'PERSONEL';
  binding: NotificationBindingRow | null;
  suggested_meta_name: string;
  default_body: string;
  meta_example_body: string;
  resolved: NotificationResolvedInfo;
}

export interface NotificationEventItem {
  key: string;
  module: string;
  module_label: string;
  group?: string;
  group_label?: string;
  label: string;
  description: string;
  has_document: boolean;
  has_image?: boolean;
  opt_in_category: string;
  variables: string[];
  meta_name_base: string;
  template_group?: string;
  template_group_label?: string;
  slots: NotificationEventSlot[];
}

export interface BirthdayMediaAsset {
  id: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  is_active: boolean;
  sort_order: number;
  sube_id: number | null;
  url: string;
  created_at: string | null;
}

export async function fetchBirthdayMedia(params?: {
  active_only?: boolean;
}): Promise<{ assets: BirthdayMediaAsset[]; total: number }> {
  const qs = new URLSearchParams();
  if (params?.active_only) qs.set('active_only', '1');
  const suffix = qs.toString() ? `?${qs}` : '';
  return request(`/birthday-media/${suffix}`);
}

export async function uploadBirthdayMedia(file: File): Promise<BirthdayMediaAsset> {
  // Sunucuya boşuna yüklemeden önce boyut kontrolü (doğum günü görseli 5 MB).
  if (file.size > BIRTHDAY_MEDIA_MAX_BYTES) {
    return Promise.reject(
      new Error(`Görsel boyutu ${formatMegabytes(BIRTHDAY_MEDIA_MAX_BYTES)} sınırını aşıyor.`),
    );
  }
  const form = new FormData();
  form.append('file', file);
  const csrf = getCsrfToken();
  const headers: Record<string, string> = { ...getContextHeaders() };
  if (csrf) headers['X-CSRFToken'] = csrf;
  const res = await fetch(communicationApiUrl('/birthday-media/'), {
    method: 'POST',
    body: form,
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const detail = err.error || err.detail || err.message;
    throw new Error(
      typeof detail === 'string' && detail.trim()
        ? detail
        : `Görsel yüklenemedi (HTTP ${res.status})`,
    );
  }
  return res.json();
}

export async function updateBirthdayMedia(
  id: string,
  data: Partial<{ is_active: boolean; sort_order: number }>,
): Promise<BirthdayMediaAsset> {
  return request(`/birthday-media/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

export async function deleteBirthdayMedia(id: string): Promise<{ success: boolean }> {
  return request(`/birthday-media/${id}/`, { method: 'DELETE' });
}

export interface NotificationEventCatalog {
  modules: Array<{ key: string; label: string }>;
  events: NotificationEventItem[];
  send_modes: Array<{ value: NotificationSendMode; label: string }>;
  template_groups?: Array<{ key: string; label: string }>;
}

export interface NotificationPreviewResult {
  event_key: string;
  recipient_type: string;
  body: string;
  send_mode: NotificationSendMode;
  uses_meta: boolean;
  meta_template_name: string;
  meta_template_language: string;
  message_template_name: string;
  channel_config_id: string | null;
  source: string;
  source_label: string;
  warnings: string[];
  would_send: boolean;
}

export async function fetchNotificationEvents(params?: {
  sube_id?: number | null;
  channel_config_id?: string | null;
}): Promise<NotificationEventCatalog> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = new URLSearchParams();
  if (kurumId) qs.set('kurum_id', kurumId);
  if (params?.sube_id) qs.set('sube_id', String(params.sube_id));
  if (params?.channel_config_id) qs.set('channel_config_id', params.channel_config_id);
  const suffix = qs.toString() ? `?${qs}` : '';
  return request(`/notification-events/${suffix}`);
}

export async function saveNotificationBinding(data: {
  event_key: string;
  recipient_type: string | 'VELI' | 'OGRENCI' | 'PERSONEL';
  sube_id?: number | null;
  channel_config_id?: string | null;
  meta_template_id?: string | null;
  message_template_id?: string | null;
  send_mode?: NotificationSendMode;
  is_active?: boolean;
}): Promise<{ id: string }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/notification-bindings/', {
    method: 'PUT',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function deleteNotificationBinding(data: {
  event_key: string;
  recipient_type: string;
  sube_id?: number | null;
  channel_config_id?: string | null;
}): Promise<{ deleted: number }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/notification-bindings/', {
    method: 'DELETE',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export interface NotificationStaffRecipientItem {
  id: number;
  ad: string;
  soyad: string;
  rol: string;
  rol_kodu: string;
  telefon: string;
  has_phone: boolean;
  selected: boolean;
}

export interface NotificationStaffRecipientList {
  event_key: string;
  event_label: string;
  items: NotificationStaffRecipientItem[];
}

export async function fetchNotificationStaffRecipients(
  eventKey: string,
  subeId?: number | null,
): Promise<NotificationStaffRecipientList> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = new URLSearchParams();
  if (kurumId) qs.set("kurum_id", kurumId);
  qs.set("event_key", eventKey);
  if (subeId) qs.set("sube_id", String(subeId));
  return request(`/notification-staff-recipients/?${qs}`);
}

export async function saveNotificationStaffRecipients(data: {
  event_key: string;
  personel_ids: number[];
  sube_id?: number | null;
}): Promise<NotificationStaffRecipientList> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request("/notification-staff-recipients/", {
    method: "PUT",
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export interface NotificationSchedule {
  event_key: string;
  is_enabled: boolean;
  send_time: string;
  report_kinds?: "ozet" | "detay" | "ikisi";
  last_sent_on: string | null;
}

export async function fetchNotificationSchedule(
  eventKey: string,
  subeId?: number | null,
): Promise<NotificationSchedule> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = new URLSearchParams();
  if (kurumId) qs.set("kurum_id", kurumId);
  qs.set("event_key", eventKey);
  if (subeId) qs.set("sube_id", String(subeId));
  return request(`/notification-schedules/?${qs}`);
}

export async function saveNotificationSchedule(data: {
  event_key: string;
  is_enabled: boolean;
  send_time: string;
  report_kinds?: "ozet" | "detay" | "ikisi";
  sube_id?: number | null;
}): Promise<NotificationSchedule> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request("/notification-schedules/", {
    method: "PUT",
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function previewNotificationBinding(data: {
  event_key: string;
  recipient_type: string;
  sube_id?: number | null;
  channel_config_id?: string | null;
  context?: Record<string, string>;
}): Promise<NotificationPreviewResult> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/notification-bindings/preview/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function fetchTemplate(id: string): Promise<MessageTemplateItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request(`/templates/${id}/${qs}`);
}

export async function createTemplate(data: {
  name: string;
  body?: string;
  header_json?: MetaTemplateHeader;
  footer_text?: string;
  category?: string;
  audience_scope?: string;
  variables_json?: string[];
  odev_pdf_role?: string;
  meta_template_id?: string | null;
  also_create_meta_template?: boolean;
  meta_channel_config_id?: string | null;
  meta_template_name?: string;
  meta_language?: string;
  meta_category?: string;
  template_group?: string;
}): Promise<MessageTemplateItem & {
  pairing?: { meta_template?: WhatsAppMetaTemplateItem; info?: string };
  info?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request('/templates/', {
    method: 'POST',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function updateTemplate(
  id: string,
  data: Partial<{
    name: string;
    body: string;
    header_json: MetaTemplateHeader;
    footer_text: string;
    category: string;
    audience_scope: string;
    is_active: boolean;
    odev_pdf_role: string;
    meta_template_id: string | null;
    template_group: string;
  }>,
): Promise<MessageTemplateItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/templates/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify({ ...data, kurum_id: kurumId }),
  });
}

export async function deleteTemplate(id: string): Promise<{
  success: boolean;
  reassigned?: Array<{ role: string; label: string; template_id: string; template_name: string }>;
  warning?: string;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/templates/${id}/?kurum_id=${kurumId}`, { method: 'DELETE' });
}

export async function fetchTemplateStats(id: string): Promise<{
  template_id: string;
  stats_sent: number;
  stats_read: number;
  stats_failed: number;
  avg_read_seconds: number;
  usage_count: number;
}> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request(`/templates/${id}/stats/?kurum_id=${kurumId}`);
}

export async function uploadCampaignAttachment(file: File): Promise<CampaignAttachmentItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const form = new FormData();
  form.append('file', file);
  if (kurumId) form.append('kurum_id', kurumId);

  const csrf = getCsrfToken();
  const headers: Record<string, string> = { ...getContextHeaders() };
  if (csrf) headers['X-CSRFToken'] = csrf;

  const res = await fetch(communicationApiUrl('/attachments/upload/'), {
    method: 'POST',
    body: form,
    credentials: 'include',
    headers,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Dosya yüklenemedi');
  }
  return res.json();
}

// ───────────────────────────────────────────────────────────────
// Sohbetler ekranı (yeni arayüz)
// ───────────────────────────────────────────────────────────────

export type ChatQuickFilter =
  | 'all'
  | 'unread'
  | 'read'
  | 'pinned'
  | 'archived'
  | 'awaiting_reply';

const CHAT_QUICK_FILTERS: readonly ChatQuickFilter[] = [
  'all',
  'unread',
  'read',
  'pinned',
  'archived',
  'awaiting_reply',
];

/** `?filter=` derin bağlantısını doğrular; tanınmayan değer için null döner. */
export function parseChatQuickFilter(raw: string | null | undefined): ChatQuickFilter | null {
  if (!raw) return null;
  return CHAT_QUICK_FILTERS.includes(raw as ChatQuickFilter) ? (raw as ChatQuickFilter) : null;
}

export type ChatTimeFilter = 'all' | '24h' | '7d' | '30d';

export interface ChatListQuery {
  /** Tek seçimli ana filtre */
  quick?: ChatQuickFilter;
  /** Çoklu seçim: öğrenci / veli / koç / öğretmen / diğer */
  kinds?: ChatContactKind[];
  time?: ChatTimeFilter;
  search?: string;
  /** Aramayı mesaj içeriğinde de çalıştır */
  searchMessages?: boolean;
  accountId?: string;
  department?: string;
  limit?: number;
  offset?: number;
  /** Sunucudan gelen `next_cursor`; verilirse `offset` yok sayılır. */
  cursor?: string;
}

export async function fetchChatConversations(
  query: ChatListQuery = {},
): Promise<ConversationsResponse> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = new URLSearchParams();
  if (kurumId) qs.set('kurum_id', kurumId);

  switch (query.quick) {
    case 'unread':
      qs.set('unread', '1');
      break;
    case 'read':
      qs.set('read', '1');
      break;
    case 'pinned':
      qs.set('pinned', '1');
      break;
    case 'archived':
      qs.set('archived', '1');
      qs.set('inbox', 'archived');
      break;
    case 'awaiting_reply':
      qs.set('awaiting_reply', '1');
      break;
    default:
      break;
  }

  if (query.kinds?.length) qs.set('contact_kinds', query.kinds.join(','));
  if (query.time && query.time !== 'all') qs.set('since', query.time);
  if (query.search) {
    qs.set('search', query.search);
    if (query.searchMessages !== false) qs.set('search_messages', '1');
  }
  if (query.accountId) qs.set('channel_config_id', query.accountId);
  if (query.department) qs.set('department', query.department);
  qs.set('period', 'all');
  qs.set('limit', String(query.limit ?? 30));
  if (query.cursor) qs.set('cursor', query.cursor);
  else if (query.offset) qs.set('offset', String(query.offset));

  return request<ConversationsResponse>(`/conversations/?${qs.toString()}`);
}

/**
 * Tek sohbetin liste satırı — aktif filtreye uymayan ya da derin bağlantıyla
 * gelen sohbet listede olmasa da açılabilsin diye.
 */
export async function fetchChatConversation(
  conversationId: string,
): Promise<ConversationListItem> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request<ConversationListItem>(`/conversations/${conversationId}/item/${qs}`);
}

function chatMutation<T>(path: string, method: string, body?: unknown): Promise<T> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  return request<T>(path, {
    method,
    body: JSON.stringify({ kurum_id: kurumId, ...(body as object || {}) }),
  });
}

export function pinConversation(
  conversationId: string,
  pin = true,
): Promise<ConversationListItem> {
  return chatMutation(`/conversations/${conversationId}/pin/`, 'PATCH', { pin });
}

export function muteConversation(
  conversationId: string,
  mute = true,
  hours?: number,
): Promise<ConversationListItem> {
  return chatMutation(`/conversations/${conversationId}/mute/`, 'PATCH', { mute, hours });
}

export function markConversationUnread(
  conversationId: string,
): Promise<ConversationListItem> {
  return chatMutation(`/conversations/${conversationId}/unread/`, 'PATCH');
}

export function deleteConversation(conversationId: string): Promise<{ ok: boolean }> {
  return chatMutation(`/conversations/${conversationId}/delete/`, 'DELETE');
}

export function markAllConversationsRead(department?: string): Promise<{
  ok: boolean;
  updated: number;
  /** false: yönetici görünümü — koçların okunmamış sayacı korunur, yalnız bildirim kapanır. */
  counters_reset?: boolean;
}> {
  return chatMutation('/conversations/read-all/', 'POST', department ? { department } : undefined);
}

export interface ChatMessageSearchHit {
  id: string;
  body: string;
  direction: 'INBOUND' | 'OUTBOUND';
  created_at: string;
}

export async function searchMessagesInConversation(
  conversationId: string,
  q: string,
): Promise<{ results: ChatMessageSearchHit[]; total: number }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = new URLSearchParams({ q });
  if (kurumId) qs.set('kurum_id', kurumId);
  return request(`/conversations/${conversationId}/messages/search/?${qs.toString()}`);
}

export async function fetchMessageContext(
  conversationId: string,
  messageId: string,
): Promise<{ messages: MessageItem[]; anchor_id: string; has_more: boolean }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request(`/conversations/${conversationId}/messages/${messageId}/context/${qs}`);
}

export function starMessage(
  conversationId: string,
  messageId: string,
  star = true,
): Promise<MessageItem> {
  return chatMutation(
    `/conversations/${conversationId}/messages/${messageId}/star/`,
    'PATCH',
    { star },
  );
}

export function pinMessage(
  conversationId: string,
  messageId: string,
  pin = true,
): Promise<MessageItem> {
  return chatMutation(
    `/conversations/${conversationId}/messages/${messageId}/pin/`,
    'PATCH',
    { pin },
  );
}

export function deleteMessage(
  conversationId: string,
  messageId: string,
): Promise<{ ok: boolean }> {
  return chatMutation(
    `/conversations/${conversationId}/messages/${messageId}/delete/`,
    'DELETE',
  );
}

export interface StarredMessageItem {
  id: string;
  conversation_id: string;
  contact_name: string;
  body: string;
  direction: 'INBOUND' | 'OUTBOUND';
  created_at: string | null;
}

export async function fetchStarredMessages(): Promise<{ messages: StarredMessageItem[] }> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request(`/messages/starred/${qs}`);
}

export interface ForwardResult {
  results: Array<{
    conversation_id: string;
    ok: boolean;
    error?: string | null;
    session_expired?: boolean;
  }>;
  sent: number;
  total: number;
}

export function forwardMessage(
  conversationId: string,
  messageId: string,
  targetConversationIds: string[],
): Promise<ForwardResult> {
  return chatMutation(
    `/conversations/${conversationId}/messages/${messageId}/forward/`,
    'POST',
    { conversation_ids: targetConversationIds },
  );
}

export interface ChatContextStudent {
  id: number;
  ad_soyad: string;
  profil_foto?: string | null;
  telefon: string;
  email: string;
  aktif: boolean;
  kayit_turu: string;
  sinif: string;
  sinif_seviyesi: string;
  sube: string;
  egitim_yili: string;
  koc: string;
  koc_id?: number | null;
}

export interface ChatContextParent {
  id: number;
  ad_soyad: string;
  yakinlik: string;
  telefon: string;
  email: string;
}

export interface ChatContextData {
  conversation_id: string;
  contact: { name: string; phone: string; type: string };
  ogrenci: ChatContextStudent | null;
  veliler: ChatContextParent[];
  sorumlu: {
    claimed_by_id?: number | null;
    claimed_by_name: string;
    assigned_coach_id?: number | null;
    assigned_coach_name: string;
  };
  kanal: { account_name: string; display_phone: string; department: string };
}

export async function fetchConversationContext(
  conversationId: string,
): Promise<ChatContextData> {
  const kurumId = readContextId(STORAGE_KEYS.activeKurum);
  const qs = kurumId ? `?kurum_id=${kurumId}` : '';
  return request(`/conversations/${conversationId}/context/${qs}`);
}

export interface GoogleContactCounts {
  synced: number;
  pending: number;
  failed: number;
  pending_delete: number;
  removing: number;
  photo_errors?: number;
}

export interface GoogleContactsAccountStatus {
  id: string;
  email: string;
  account_type: string;
  account_type_label: string;
  is_default: boolean;
  is_active: boolean;
  connected: boolean;
  syncing?: boolean;
  last_synced_at: string | null;
  last_sync_error: string;
  last_sync_stats: Record<string, number>;
  counts: GoogleContactCounts;
  photo_error?: string;
}

export interface GoogleContactsStatus {
  oauth_configured: boolean;
  missing_settings: string[];
  credential_source?: 'database' | 'environment' | 'none' | string;
  client_id?: string;
  has_client_secret?: boolean;
  redirect_path: string;
  redirect_uri_override: string;
  accounts: GoogleContactsAccountStatus[];
}

export interface GoogleContactsSyncResult {
  enqueued: number;
  processed: number;
  created: number;
  updated: number;
  deleted: number;
  failed: number;
  skipped: number;
  remaining: number;
  error: string;
  retry_after_seconds?: number;
  started?: boolean;
  already_running?: boolean;
  disconnected?: boolean;
}

export function fetchGoogleContactsStatus(): Promise<GoogleContactsStatus> {
  return request<GoogleContactsStatus>('/google-contacts/');
}

export function saveGoogleContactsCredentials(body: {
  client_id: string;
  client_secret?: string;
}): Promise<{ oauth_configured: boolean; client_id: string; has_client_secret: boolean }> {
  return request('/google-contacts/credentials/', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function connectGoogleContacts(origin: string): Promise<{ authorization_url: string }> {
  return request('/google-contacts/connect/', {
    method: 'POST',
    body: JSON.stringify({ origin }),
  });
}

export function syncGoogleContacts(body: {
  enqueue?: boolean;
  enqueue_only?: boolean;
  retry_failed?: boolean;
  background?: boolean;
  limit?: number;
  account_id?: string;
}): Promise<GoogleContactsSyncResult> {
  return request('/google-contacts/sync/', {
    method: 'POST',
    body: JSON.stringify(body),
    timeoutMs: 60_000,
  });
}

export function disconnectGoogleContacts(
  accountId: string,
  purge = false,
): Promise<GoogleContactsSyncResult & { account: GoogleContactsAccountStatus }> {
  return request(`/google-contacts/accounts/${accountId}/disconnect/`, {
    method: 'POST',
    body: JSON.stringify({ purge, limit: 25 }),
    timeoutMs: 60_000,
  });
}
