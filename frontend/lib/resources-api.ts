/**
 * Resources & Assignments API Client
 * Kaynak Kütüphanesi, Öğrenci Kaynak Havuzu ve Ödev modülleri için merkezi API fonksiyonları
 */

import { apiGet, apiPost, apiPostForm, apiPut, apiPatch, apiDelete, ApiResponse, extractApiError, getContextHeaders } from './api';
import { notifyResourcesChanged } from './resources-events';
import { withRequestTimeout } from './request-timeout';
import { dedupeAsync } from './dedupe-fetch';

// ═══════════════════════════════════════════════════════
// TYPES - Kaynak Kütüphanesi (Resources)
// ═══════════════════════════════════════════════════════

export interface Ders {
  id: number;
  ad: string;
  kod: string;
}

export interface SinifSeviyesi {
  id: number;
  ad: string;
  kod: string;
}

export interface BookType {
  id: number;
  kod: string;
  ad: string;
  renk: string;
  ikon: string;
  sira?: number;
}

export interface BookTypeCreateUpdate {
  kod: string;
  ad: string;
  renk: string;
  ikon: string;
  sira?: number;
}

export interface ResourceContent {
  id: number;
  ad: string;
  content_type: string;
  content_type_display: string;
  sira: number;
  question_count: number | null;
  difficulty: string;
  difficulty_display: string;
  page_start: number | null;
  page_end: number | null;
  page_count: number | null;
  estimated_minutes: number | null;
  video_url: string;
  video_duration?: number | null;
  aciklama?: string;
  aktif_mi: boolean;
}

export interface ResourceTopic {
  id: number;
  ad: string;
  kod: string;
  sira: number;
  content_count: number;
  contents: ResourceContent[];
  aktif_mi: boolean;
}

export interface ResourceUnit {
  id: number;
  ad: string;
  kod: string;
  sira: number;
  topic_count: number;
  topics: ResourceTopic[];
  aktif_mi: boolean;
}

export interface ResourcePublisher {
  id: number;
  kurum_id?: number;
  ad: string;
  kisa_ad: string;
  logo_url?: string;
  aktif_mi: boolean;
  aciklama: string;
  eslesme_anahtarlari: string;
  sira?: number;
  book_count?: number;
  used_book_count?: number;
  student_usage_count?: number;
}

export interface ResourceBook {
  id: number;
  ad: string;
  kod: string;
  book_type: number;
  book_type_display: string;
  book_type_renk?: string;
  ders: number;
  ders_ad: string;
  sinif_seviyesi: number;
  sinif_seviyesi_ad: string;
  sinif_seviyeleri?: number[];
  sinif_seviyeleri_ad?: string;
  publisher?: number | null;
  yayinevi: string;
  yazar: string;
  yayin_yili: number | null;
  toplam_sayfa: number | null;
  zorluk_min: number | null;
  zorluk_max: number | null;
  zorluk_display: string | null;
  kapak_url: string;
  aciklama: string;
  aktif_mi: boolean;
  icerik_tamamlandi_mi: boolean;
  isbn: string;
  sira: number;
  unit_count: number;
  topic_count: number;
  content_count: number;
  /** Aktif içeriklerin question_count toplamı */
  total_question_count?: number;
  created_by_id?: number | null;
  created_by_ad?: string;
  updated_by_id?: number | null;
  updated_by_ad?: string;
  created_at?: string;
  updated_at?: string;
  units?: ResourceUnit[];
}

export interface BookStructure extends ResourceBook {
  units: ResourceUnit[];
}

// ═══════════════════════════════════════════════════════
// TYPES - Öğrenci Kaynak Havuzu (Student Resources)
// ═══════════════════════════════════════════════════════

export interface StudentWithResources {
  id: number;
  ad: string;
  soyad: string;
  ogrenci_no: string;
  profil_foto: string | null;
  total_resources: number;
  completed: number;
  in_progress: number;
  assigned?: number;
  overdue: number;
  avg_progress: number;
  risk_score: number;
  has_resources: boolean;
}

export interface StudentResourceKPI {
  total_students: number;
  with_resources: number;
  without_resources: number;
  with_incomplete: number;
  with_overdue: number;
  avg_completion: number;
}

export interface StudentResourceAssignment {
  id: number;
  resource_book: number;
  resource_name: string;
  resource_type: string;
  resource_type_kod?: string;
  resource_type_renk: string;
  resource_yayin_yili: number | null;
  resource_yayinevi: string;
  kapak_url?: string;
  difficulty_level_snapshot: string;
  status: string;
  status_display: string;
  ownership_type: string;
  ownership_type_display: string;
  progress_percent: number;
  assigned_at: string | null;
  due_date: string | null;
  completed_at: string | null;
  notes: string;
  is_overdue: boolean;
  lesson?: number;
  lesson_name?: string;
}

export interface StudentResourceLesson {
  lesson_id: number;
  lesson_name: string;
  resources: StudentResourceAssignment[];
  total: number;
  completed: number;
  completion_percent: number;
}

export interface StudentResourceDetail {
  student: {
    id: number;
    ad: string;
    soyad: string;
    full_name: string;
    profil_foto: string | null;
  };
  summary: {
    total_lessons: number;
    total_resources: number;
    completed: number;
    in_progress: number;
    assigned: number;
    overdue: number;
    avg_progress: number;
  };
  lessons: StudentResourceLesson[];
  active_purchase_lists?: ActivePurchaseList[];
}

export type PurchaseListItemStatus = 'PENDING' | 'RECEIVED' | 'NOT_RECEIVED' | 'CANCELLED';

export interface ActivePurchaseListItem {
  id: number;
  resource_name: string;
  kapak_url?: string;
  item_status: PurchaseListItemStatus;
  item_status_display: string;
}

export interface ActivePurchaseList {
  id: number;
  title: string;
  list_type: 'PURCHASE' | 'INSTITUTION';
  list_type_display: string;
  status: string;
  items: ActivePurchaseListItem[];
}

export interface AvailableResource {
  id: number;
  ad: string;
  kod: string;
  ders_id: number;
  ders_ad: string;
  book_type: string;
  book_type_renk: string;
  yayinevi: string;
  yayin_yili: number | null;
  zorluk_min: number | null;
  zorluk_max: number | null;
  zorluk_display: string | null;
  toplam_sayfa: number | null;
  kapak_url?: string;
  icerik_tamamlandi_mi?: boolean;
  acquisition_status?: string | null;
  acquisition_label?: string | null;
  selectable?: boolean;
  hidden?: boolean;
}

// ═══════════════════════════════════════════════════════
// TYPES - Ödev (Manual Assignments)
// ═══════════════════════════════════════════════════════

export interface AssignmentTask {
  id: number;
  task_type: string;
  title: string;
  description: string;
  content_id: number | null;
  content?: ResourceContent | number | null;
  content_topic_name?: string | null;
  content_topic_id?: number | null;
  content_unit_name?: string | null;
  content_unit_id?: number | null;
  content_sira?: number | null;
  quota_kind?: string;
  remaining_question_count?: number | null;
  order?: number;
  question_count: number | null;
  page_count: number | null;
  is_required: boolean;
  status: string;
  completed_at: string | null;
  is_completion_task?: boolean;
  previous_task_completion_percent?: number | null;
  previous_assignment_title?: string;
}

export interface AssignmentLesson {
  id: number;
  lesson: number;
  lesson_name: string;
  resource_book: number;
  resource_book_name: string;
  topic_name: string;
  content_mode: string;
  k3_mode?: string;
  k3_mode_display?: string;
  k3_target_minutes?: number | null;
  notes: string;
  tasks: AssignmentTask[];
}

export interface ManualAssignment {
  id: number;
  student: number;
  student_name: string;
  coach: number | null;
  coach_name: string | null;
  title: string;
  description: string;
  priority: string;
  priority_display: string;
  status: string;
  status_display: string;
  risk_status: string;
  risk_status_display: string;
  due_date: string | null;
  source_assignment: number | null;
  lessons: AssignmentLesson[];
  total_tasks: number;
  completed_tasks: number;
  progress_percent: number;
  is_control_locked?: boolean;
  can_override_control_lock?: boolean;
  control_opened_for_coach?: boolean;
  can_open_for_coach?: boolean;
  can_set_control_date?: boolean;
  unlock_requested_at?: string | null;
  unlock_request_reason?: string;
  unlock_requested_by_name?: string | null;
  can_request_unlock?: boolean;
  has_been_notified?: boolean;
  created_at: string;
  updated_at: string;
}

export interface AssignmentPackageItem {
  id?: number;
  book_id: number;
  book_name: string;
  content_id: number;
  content_name: string;
  content_type: string;
  /** Kitap yapısındaki konu ID — Ödev Ver sepetine doğru gruplama için gerekli. */
  topic_id?: number | null;
  topic_name: string;
  /** Kitap yapısındaki ünite ID — Ödev Ver sepetine doğru gruplama için gerekli. */
  unit_id?: number | null;
  unit_name: string;
  question_count: number | null;
  page_start: number | null;
  page_end: number | null;
  k3_mode?: string;
  k3_target_minutes?: number | null;
  order?: number;
}

export interface AssignmentPackage {
  id: number;
  name: string;
  description: string;
  ders_ad: string;
  sinif_seviyesi: string;
  usage_count: number;
  is_active?: boolean;
  items?: AssignmentPackageItem[];
  item_count?: number;
  created_by?: number | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
}

export interface AssignmentPackageCreateUpdate {
  name: string;
  description?: string;
  ders_ad?: string;
  sinif_seviyesi?: string;
  items?: Omit<AssignmentPackageItem, 'id'>[];
}

export interface AssignmentCreatePayload {
  exam_study_action?: number;
  student: number;
  title: string;
  description?: string;
  priority?: string;
  due_date?: string | null;
  status?: 'DRAFT' | 'PUBLISHED' | 'ASSIGNED';
  source_assignment?: number;
  template_id?: number;
  lessons: {
    resource_book: number;
    topic_name: string;
    content_mode: string;
    k3_mode?: string;
    k3_target_minutes?: number | null;
    notes?: string;
    order?: number;
    tasks: {
      task_type: string;
      title: string;
      description?: string;
      content_id?: number;
      question_count?: number | null;
      page_count?: number | null;
      is_required?: boolean;
      order?: number;
      is_completion_task?: boolean;
      previous_task_completion_percent?: number | null;
      previous_assignment_title?: string;
      quota_kind?: 'PARAGRAF' | 'PROBLEM' | '';
    }[];
  }[];
}

// ═══════════════════════════════════════════════════════
// API - Metadata (Ders, Sınıf Seviyesi)
// ═══════════════════════════════════════════════════════

/**
 * Ders listesini getir
 */
export async function fetchDersler(): Promise<ApiResponse<Ders[]>> {
  return apiGet<Ders[]>('/egitim-tanimlari/api/ders/');
}

/**
 * Sınıf seviyesi listesini getir
 */
export async function fetchSinifSeviyeleri(): Promise<ApiResponse<SinifSeviyesi[]>> {
  return apiGet<SinifSeviyesi[]>('/egitim-tanimlari/api/sinif-seviyesi/');
}

// ═══════════════════════════════════════════════════════
// API - Book Types
// ═══════════════════════════════════════════════════════

/**
 * Kitap türlerini listele
 */
export async function fetchBookTypes(): Promise<ApiResponse<BookType[]>> {
  return apiGet<BookType[]>('/api/resources/book-types/');
}

/**
 * Kitap türü oluştur
 */
export async function createBookType(data: BookTypeCreateUpdate): Promise<ApiResponse<BookType>> {
  return apiPost<BookType>('/api/resources/book-types/', data);
}

/**
 * Kitap türü güncelle
 */
export async function updateBookType(id: number, data: BookTypeCreateUpdate): Promise<ApiResponse<BookType>> {
  return apiPut<BookType>(`/api/resources/book-types/${id}/`, data);
}

/**
 * Kitap türü sil
 */
export async function deleteBookType(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`/api/resources/book-types/${id}/`);
}

// ═══════════════════════════════════════════════════════
// API - Books
// ═══════════════════════════════════════════════════════

/**
 * Kitap listesini getir
 */
export async function fetchBooks(
  params?: {
    ders?: string;
    sinif_seviyesi?: string;
    book_type?: string;
    yayin_yili?: string;
    publisher?: string;
    search?: string;
    icerik_tamamlandi?: string;
  },
  options?: { signal?: AbortSignal },
): Promise<ApiResponse<ResourceBook[]>> {
  const searchParams = new URLSearchParams();
  if (params?.ders) searchParams.append('ders', params.ders);
  if (params?.sinif_seviyesi) searchParams.append('sinif_seviyesi', params.sinif_seviyesi);
  if (params?.book_type) searchParams.append('book_type', params.book_type);
  if (params?.yayin_yili) searchParams.append('yayin_yili', params.yayin_yili);
  if (params?.publisher) searchParams.append('publisher', params.publisher);
  if (params?.search) searchParams.append('search', params.search);
  if (params?.icerik_tamamlandi) searchParams.append('icerik_tamamlandi', params.icerik_tamamlandi);

  const qs = searchParams.toString();
  return apiGet<ResourceBook[]>(`/api/resources/books/${qs ? `?${qs}` : ''}`, options);
}

export async function fetchPublishers(params?: {
  aktif?: string;
  search?: string;
}): Promise<ApiResponse<ResourcePublisher[]>> {
  const searchParams = new URLSearchParams();
  if (params?.aktif) searchParams.append('aktif', params.aktif);
  if (params?.search) searchParams.append('search', params.search);
  const qs = searchParams.toString();
  return apiGet<ResourcePublisher[]>(`/api/resources/publishers/${qs ? `?${qs}` : ''}`);
}

export async function createPublisher(data: Partial<ResourcePublisher>): Promise<ApiResponse<ResourcePublisher>> {
  return apiPost<ResourcePublisher>('/api/resources/publishers/', data);
}

export async function updatePublisher(id: number, data: Partial<ResourcePublisher>): Promise<ApiResponse<ResourcePublisher>> {
  return apiPut<ResourcePublisher>(`/api/resources/publishers/${id}/`, data);
}

export async function deletePublisher(id: number): Promise<ApiResponse<{
  book_count?: number;
  books?: Array<{ id: number; ad: string; kod?: string }>;
}>> {
  return apiDelete(`/api/resources/publishers/${id}/`);
}

export async function uploadPublisherLogo(id: number, file: File): Promise<ApiResponse<ResourcePublisher>> {
  const form = new FormData();
  form.append('logo', file);
  return apiPostForm<ResourcePublisher>(`/api/resources/publishers/${id}/upload-logo/`, form);
}

export async function clearPublisherLogo(id: number): Promise<ApiResponse<ResourcePublisher>> {
  const form = new FormData();
  form.append('remove', '1');
  return apiPostForm<ResourcePublisher>(`/api/resources/publishers/${id}/upload-logo/`, form);
}

export interface PublisherMatchItem {
  book_id: number;
  book_ad: string;
  publisher_id: number | null;
  publisher_ad: string;
  matched_key: string;
  confidence: number;
  confidence_percent: number;
}

export async function fetchPublisherMatchSuggestions(): Promise<ApiResponse<{
  items: PublisherMatchItem[];
  total: number;
  with_suggestion: number;
}>> {
  return apiGet('/api/resources/publisher-match/suggestions/');
}

export async function confirmPublisherMatch(payload: {
  items?: Array<{ book_id: number; publisher_id: number }>;
  book_ids?: number[];
  publisher_id?: number;
}): Promise<ApiResponse<{ updated: number }>> {
  return apiPost('/api/resources/publisher-match/confirm/', payload);
}

export async function manualBulkPublisherMatch(payload: {
  book_ids: number[];
  publisher_id: number;
}): Promise<ApiResponse<{ updated: number }>> {
  return apiPost('/api/resources/publisher-match/manual-bulk/', payload);
}

export async function bulkArchiveBooks(bookIds: number[]): Promise<ApiResponse<{ updated: number }>> {
  return apiPost('/api/resources/books/bulk-archive/', { book_ids: bookIds });
}

async function analyticsGet<T>(path: string, params?: Record<string, string | undefined>): Promise<ApiResponse<T>> {
  const searchParams = new URLSearchParams();
  if (params) {
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== '') searchParams.append(k, v);
    });
  }
  const qs = searchParams.toString();
  return apiGet<T>(`/api/resources/analytics/${path}${qs ? `?${qs}` : ''}`);
}

export const fetchAnalyticsSummary = (params?: Record<string, string | undefined>) =>
  analyticsGet<Record<string, number>>('summary/', params);
export const fetchAnalyticsBundle = (params?: Record<string, string | undefined>) =>
  analyticsGet<{
    summary: Record<string, number>;
    action_items: Record<string, number>;
    priority: Record<string, number>;
    usage_rate: Record<string, number>;
  }>('bundle/', params);
export const fetchAnalyticsActionItems = (params?: Record<string, string | undefined>) =>
  analyticsGet<Record<string, number>>('action-items/', params);
export const fetchAnalyticsTopBooks = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('top-books/', params);
export const fetchAnalyticsPublishers = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('publishers/', params);
export const fetchAnalyticsByLesson = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('by-lesson/', params);
export const fetchAnalyticsIncomplete = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('incomplete/', params);
export const fetchAnalyticsIntervention = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('intervention/', params);
export const fetchAnalyticsPriority = (params?: Record<string, string | undefined>) =>
  analyticsGet<Record<string, number>>('priority-summary/', params);
export const fetchAnalyticsUsageTrend = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('usage-trend/', params);
export const fetchAnalyticsAvgPerStudent = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('avg-per-student/', params);
export const fetchAnalyticsByCoach = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('by-coach/', params);
export const fetchAnalyticsByCreator = (params?: Record<string, string | undefined>) =>
  analyticsGet<{
    summary: {
      total_books: number;
      tracked_books: number;
      legacy_unknown_books: number;
      total_units: number;
      tracked_units: number;
      creator_count: number;
    };
    creators: Array<{
      user_id: number | null;
      ad_soyad: string;
      is_unknown: boolean;
      book_count: number;
      complete_count: number;
      incomplete_count: number;
      unit_count: number;
      last_added_at: string | null;
    }>;
    recent_books: Array<{
      id: number;
      ad: string;
      ders_ad: string;
      publisher_ad: string;
      icerik_tamamlandi_mi: boolean;
      unit_count: number;
      created_by_id: number | null;
      created_by_ad: string;
      created_at: string | null;
    }>;
  }>('by-creator/', params);
export const fetchAnalyticsMatrix = (params?: Record<string, string | undefined>) =>
  analyticsGet<any>('lesson-publisher-matrix/', params);
export const fetchAnalyticsUsageRate = (params?: Record<string, string | undefined>) =>
  analyticsGet<Record<string, number>>('usage-rate/', params);
export const fetchAnalyticsIdle = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('idle/', params);
export const fetchAnalyticsHotIncomplete = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('hot-incomplete/', params);
export const fetchAnalyticsPoolGrowth = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('pool-growth/', params);
export const fetchAnalyticsChurn = (params?: Record<string, string | undefined>) =>
  analyticsGet<any[]>('churn/', params);
export const fetchAnalyticsSearch = (q: string) =>
  analyticsGet<any>('search/', { q });
export const fetchAnalyticsBookStudents = (bookId: number) =>
  analyticsGet<any[]>('book-students/', { book_id: String(bookId) });

export async function downloadAnalyticsPdf(payload: {
  report_type: string;
} & Record<string, string | undefined>): Promise<Blob | null> {
  try {
    const res = await fetch('/api/resources/analytics/report-pdf/', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...getContextHeaders(),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

export async function downloadAnalyticsXlsx(payload: {
  report_type: string;
} & Record<string, string | undefined>): Promise<Blob | null> {
  try {
    const res = await fetch('/api/resources/analytics/report-xlsx/', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...getContextHeaders(),
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

export async function suggestBookKod(params: {
  book_type: string;
  ders: string;
  exclude_id?: number;
}): Promise<ApiResponse<{ kod: string }>> {
  const searchParams = new URLSearchParams({
    book_type: params.book_type,
    ders: params.ders,
  });
  if (params.exclude_id) searchParams.append('exclude_id', String(params.exclude_id));
  return apiGet<{ kod: string }>(`/api/resources/books/suggest-kod/?${searchParams.toString()}`);
}

export async function suggestUnitKod(params: {
  book: number;
  exclude_id?: number;
}): Promise<ApiResponse<{ kod: string }>> {
  const searchParams = new URLSearchParams({ book: String(params.book) });
  if (params.exclude_id) searchParams.append('exclude_id', String(params.exclude_id));
  return apiGet<{ kod: string }>(`/api/resources/units/suggest-kod/?${searchParams.toString()}`);
}

export async function suggestTopicKod(params: {
  unit: number;
  exclude_id?: number;
}): Promise<ApiResponse<{ kod: string }>> {
  const searchParams = new URLSearchParams({ unit: String(params.unit) });
  if (params.exclude_id) searchParams.append('exclude_id', String(params.exclude_id));
  return apiGet<{ kod: string }>(`/api/resources/topics/suggest-kod/?${searchParams.toString()}`);
}

export interface TestBatchPreview {
  mode: string;
  prefix: string;
  start: number;
  start_mode: string;
  count: number;
  next_sira: number;
  names: string[];
}

export async function fetchNextTestBatch(params: {
  topic: number;
  count: number;
  mode: 'numbered' | 'series';
  prefix?: string;
  start?: 'auto' | number;
}): Promise<ApiResponse<TestBatchPreview>> {
  const searchParams = new URLSearchParams({
    topic: String(params.topic),
    count: String(params.count),
    mode: params.mode,
  });
  if (params.mode === 'series' && params.prefix) {
    searchParams.append('prefix', params.prefix);
  }
  if (params.start !== undefined && params.start !== 'auto') {
    searchParams.append('start', String(params.start));
  } else {
    searchParams.append('start', 'auto');
  }
  return apiGet<TestBatchPreview>(`/api/resources/contents/next-test-batch/?${searchParams.toString()}`);
}

/** Tek kitap detayı */
export async function fetchBook(bookId: number): Promise<ApiResponse<ResourceBook>> {
  return apiGet<ResourceBook>(`/api/resources/books/${bookId}/`);
}

/**
 * Kitap detayını (yapısıyla birlikte) getir
 * studentId: ödev verirken atama üzerinden yapı okuma (şube uyumsuzluğunda fallback)
 */
export async function fetchBookStructure(
  bookId: number,
  options?: { studentId?: number }
): Promise<ApiResponse<BookStructure>> {
  const qs = options?.studentId ? `?student_id=${options.studentId}` : '';
  return apiGet<BookStructure>(`/api/resources/books/${bookId}/structure/${qs}`);
}

/**
 * Kitap oluştur
 */
export async function createBook(data: Partial<ResourceBook>): Promise<ApiResponse<ResourceBook>> {
  return apiPost<ResourceBook>('/api/resources/books/', data);
}

/**
 * Kitap güncelle
 */
export async function updateBook(id: number, data: Partial<ResourceBook>): Promise<ApiResponse<ResourceBook>> {
  return apiPut<ResourceBook>(`/api/resources/books/${id}/`, data);
}

/**
 * Kitap sil
 */
export async function deleteBook(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`/api/resources/books/${id}/`);
}

/**
 * Kitabı tüm yapısıyla kopyala
 */
export async function duplicateBook(
  id: number,
  data: { ad: string; kod: string }
): Promise<ApiResponse<ResourceBook>> {
  return apiPost<ResourceBook>(`/api/resources/books/${id}/duplicate/`, data);
}

/** Üniteyi konuları ve içerikleriyle kopyala */
export async function duplicateUnit(
  id: number,
  data: { ad: string; kod?: string }
): Promise<ApiResponse<{ id: number; ad: string; kod: string }>> {
  return apiPost(`/api/resources/units/${id}/duplicate/`, data);
}

/** Konuyu içerikleriyle kopyala */
export async function duplicateTopic(
  id: number,
  data: { ad: string; kod?: string }
): Promise<ApiResponse<{ id: number; ad: string; kod: string }>> {
  return apiPost(`/api/resources/topics/${id}/duplicate/`, data);
}

/** İçeriği (test) hemen altına çoğalt — ad numarası +1 */
export async function duplicateContent(
  id: number,
  data?: { ad?: string }
): Promise<ApiResponse<ResourceContent>> {
  return apiPost(`/api/resources/contents/${id}/duplicate/`, data || {});
}

/** Seçili içerikleri hedef konuya kopyala veya taşı */
export async function bulkTransferContents(payload: {
  content_ids: number[];
  target_topic_id: number;
  mode: "copy" | "move";
}): Promise<ApiResponse<{ mode: string; target_topic_id: number; ids: number[] }>> {
  return apiPost("/api/resources/contents/bulk-transfer/", payload);
}

/** Seçili içerikleri toplu sil */
export async function bulkDeleteContents(
  contentIds: number[],
): Promise<ApiResponse<{ deleted_count: number; ids: number[] }>> {
  return apiPost("/api/resources/contents/bulk-delete/", { content_ids: contentIds });
}

/** Seçili içeriklere ön başlık ekle: "Ön Başlık/Test-13" veya "Ön Başlık 1/Test-13" */
export async function bulkPrefixContentNames(payload: {
  content_ids: number[];
  prefix: string;
  with_number?: boolean;
  start_number?: number;
}): Promise<ApiResponse<{ items: Array<{ id: number; ad: string }>; count: number }>> {
  return apiPost("/api/resources/contents/bulk-prefix-name/", payload);
}

/** Seçili içerikleri yeni konuya taşı (konu seçimin altına eklenir) */
export async function groupContentsIntoTopic(payload: {
  content_ids: number[];
  ad: string;
  kod?: string;
}): Promise<ApiResponse<{
  id: number;
  ad: string;
  kod: string;
  sira: number;
  unit_id: number;
  moved_ids: number[];
}>> {
  return apiPost("/api/resources/topics/group-contents/", payload);
}

/** Konuyu başka üniteye taşı veya kopyala (içerikler konuyla gelir) */
export async function moveTopic(
  topicId: number,
  targetUnitId: number,
  mode: "move" | "copy" = "move",
): Promise<ApiResponse<{
  id: number;
  ad: string;
  kod: string;
  unit_id: number;
  sira: number;
  mode?: string;
}>> {
  return apiPost(`/api/resources/topics/${topicId}/move/`, {
    target_unit_id: targetUnitId,
    mode,
  });
}

export type BookBulkImportResult = {
  toplam_satir: number;
  eklenen: number;
  guncellenen: number;
  atlanan: number;
  hatali: number;
  hatalar: { satir: number; ad: string; neden: string }[];
};

export async function downloadBookImportTemplate(): Promise<Blob> {
  const { getContextHeaders } = await import('@/lib/api');
  const res = await fetch('/api/resources/books/import-template/', {
    credentials: 'include',
    headers: getContextHeaders(),
  });
  if (!res.ok) throw new Error('Şablon indirilemedi');
  return res.blob();
}

export async function bulkImportBooksExcel(file: File): Promise<ApiResponse<BookBulkImportResult>> {
  const { getContextHeaders } = await import('@/lib/api');
  const form = new FormData();
  form.append('file', file);
  const res = await fetch('/api/resources/books/bulk-import/', {
    method: 'POST',
    credentials: 'include',
    headers: getContextHeaders(),
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) {
    return { success: false, error: data.error || 'Toplu yükleme başarısız' };
  }
  return { success: true, data: data.data as BookBulkImportResult, message: data.message };
}

export async function uploadBookKapak(
  bookId: number,
  file: File,
): Promise<ApiResponse<{ kapak_url: string }>> {
  const form = new FormData();
  form.append('kapak', file);
  return apiPostForm<{ kapak_url: string }>(`/api/resources/books/${bookId}/upload-kapak/`, form);
}

export async function deleteBookKapak(
  bookId: number,
): Promise<ApiResponse<{ kapak_url: string }>> {
  return apiDelete<{ kapak_url: string }>(`/api/resources/books/${bookId}/delete-kapak/`);
}

export const BOOK_EXPORT_COLUMNS = [
  { key: 'ad', label: 'Kitap Adı' },
  { key: 'kod', label: 'Kod' },
  { key: 'book_type', label: 'Kitap Türü' },
  { key: 'ders', label: 'Ders' },
  { key: 'sinif', label: 'Sınıf' },
  { key: 'yayinevi', label: 'Yayınevi' },
  { key: 'yazar', label: 'Yazar' },
  { key: 'yayin_yili', label: 'Yayın Yılı' },
  { key: 'isbn', label: 'ISBN' },
  { key: 'zorluk', label: 'Zorluk' },
  { key: 'unit_count', label: 'Ünite' },
  { key: 'topic_count', label: 'Konu' },
  { key: 'content_count', label: 'İçerik' },
  { key: 'aktif', label: 'Aktif' },
  { key: 'aciklama', label: 'Açıklama' },
] as const;

export const DEFAULT_BOOK_EXPORT_KEYS = [
  'ad', 'kod', 'book_type', 'ders', 'sinif', 'yayinevi', 'yazar', 'yayin_yili',
];

export type BookExportFilters = {
  ders?: string;
  sinif_seviyesi?: string;
  book_type?: string;
  yayin_yili?: string;
  publisher?: string;
  icerik_tamamlandi?: string;
  search?: string;
};

function buildBookExportParams(
  filters: BookExportFilters,
  columnKeys: string[],
  format: 'json' | 'csv' | 'xlsx',
): URLSearchParams {
  const params = new URLSearchParams();
  params.set('columns', columnKeys.join(','));
  params.set('format', format);
  if (filters.ders) params.set('ders', filters.ders);
  if (filters.sinif_seviyesi) params.set('sinif_seviyesi', filters.sinif_seviyesi);
  if (filters.book_type) params.set('book_type', filters.book_type);
  if (filters.yayin_yili) params.set('yayin_yili', filters.yayin_yili);
  if (filters.publisher) params.set('publisher', filters.publisher);
  if (filters.icerik_tamamlandi) params.set('icerik_tamamlandi', filters.icerik_tamamlandi);
  if (filters.search) params.set('search', filters.search);
  return params;
}

export async function fetchBookExportRows(
  filters: BookExportFilters,
  columnKeys: string[],
): Promise<{ rows: Record<string, string>[]; columns: string[]; total: number }> {
  const { getContextHeaders } = await import('@/lib/api');
  const params = buildBookExportParams(filters, columnKeys, 'json');

  const res = await fetch(`/api/resources/books/export/?${params}`, {
    credentials: 'include',
    headers: getContextHeaders(),
  });
  if (!res.ok) throw new Error('Dışa aktarma verisi alınamadı');
  const data = await res.json();
  if (!data.success) throw new Error(data.error || 'Dışa aktarma başarısız');
  return {
    rows: data.rows || [],
    columns: data.columns || columnKeys,
    total: data.total ?? (data.rows?.length || 0),
  };
}

export async function downloadBookExportCsv(
  filters: BookExportFilters,
  columnKeys: string[],
): Promise<Blob> {
  const { getContextHeaders } = await import('@/lib/api');
  const params = buildBookExportParams(filters, columnKeys, 'csv');

  const res = await fetch(`/api/resources/books/export/?${params}`, {
    credentials: 'include',
    headers: getContextHeaders(),
  });
  if (!res.ok) throw new Error('CSV dışa aktarma başarısız');
  return res.blob();
}

export async function downloadBookExportXlsx(
  filters: BookExportFilters,
  columnKeys: string[],
): Promise<Blob> {
  const { getContextHeaders } = await import('@/lib/api');
  const params = buildBookExportParams(filters, columnKeys, 'xlsx');

  const res = await fetch(`/api/resources/books/export/?${params}`, {
    credentials: 'include',
    headers: getContextHeaders(),
  });
  if (!res.ok) throw new Error('Excel dışa aktarma başarısız');
  return res.blob();
}

/**
 * Ünite sıralamasını güncelle
 */
export async function reorderUnits(orderedIds: number[]): Promise<ApiResponse<void>> {
  return apiPost<void>('/api/resources/units/reorder/', { ordered_ids: orderedIds });
}

/**
 * Konu sıralamasını güncelle
 */
export async function reorderTopics(orderedIds: number[]): Promise<ApiResponse<void>> {
  return apiPost<void>('/api/resources/topics/reorder/', { ordered_ids: orderedIds });
}

/**
 * İçerik sıralamasını güncelle
 */
export async function reorderContents(orderedIds: number[]): Promise<ApiResponse<void>> {
  return apiPost<void>('/api/resources/contents/reorder/', { ordered_ids: orderedIds });
}

// ═══════════════════════════════════════════════════════
// API - Units
// ═══════════════════════════════════════════════════════

/**
 * Ünite oluştur
 */
export async function createUnit(data: {
  book: number;
  ad: string;
  kod?: string;
  sira: number;
  aktif_mi?: boolean;
}): Promise<ApiResponse<ResourceUnit>> {
  return apiPost<ResourceUnit>('/api/resources/units/', data);
}

/**
 * Ünite güncelle
 */
export async function updateUnit(id: number, data: Partial<ResourceUnit>): Promise<ApiResponse<ResourceUnit>> {
  return apiPut<ResourceUnit>(`/api/resources/units/${id}/`, data);
}

/**
 * Ünite sil
 */
export async function deleteUnit(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`/api/resources/units/${id}/`);
}

/**
 * Toplu ünite oluştur
 */
export async function bulkCreateUnits(
  bookId: number,
  units: { ad: string; kod: string }[],
  startSira: number = 1
): Promise<ApiResponse<ResourceUnit>[]> {
  const promises = units.map((unit, index) => {
    const sira = startSira + index;
    const kod = unit.kod.trim() || `UNITE_${sira}`;
    return createUnit({
      book: bookId,
      ad: unit.ad.trim(),
      kod: kod.toUpperCase().replace(/\s/g, '_'),
      sira,
      aktif_mi: true,
    });
  });
  return Promise.all(promises);
}

// ═══════════════════════════════════════════════════════
// API - Topics
// ═══════════════════════════════════════════════════════

/**
 * Konu oluştur
 */
export async function createTopic(data: {
  unit: number;
  ad: string;
  kod?: string;
  sira: number;
  aktif_mi?: boolean;
}): Promise<ApiResponse<ResourceTopic>> {
  return apiPost<ResourceTopic>('/api/resources/topics/', data);
}

/**
 * Konu güncelle
 */
export async function updateTopic(id: number, data: Partial<ResourceTopic>): Promise<ApiResponse<ResourceTopic>> {
  return apiPut<ResourceTopic>(`/api/resources/topics/${id}/`, data);
}

/**
 * Konu sil
 */
export async function deleteTopic(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`/api/resources/topics/${id}/`);
}

/**
 * Toplu konu oluştur
 */
export async function bulkCreateTopics(
  unitId: number,
  topics: { ad: string; kod: string }[],
  startSira: number = 1
): Promise<ApiResponse<ResourceTopic>[]> {
  const promises = topics.map((topic, index) => {
    const sira = startSira + index;
    const kod = topic.kod.trim() || `KONU_${sira}`;
    return createTopic({
      unit: unitId,
      ad: topic.ad.trim(),
      kod: kod.toUpperCase().replace(/\s/g, '_'),
      sira,
      aktif_mi: true,
    });
  });
  return Promise.all(promises);
}

// ═══════════════════════════════════════════════════════
// API - Contents
// ═══════════════════════════════════════════════════════

/**
 * İçerik listesini getir (konu bazlı)
 */
export async function fetchContents(topicId: number): Promise<ApiResponse<ResourceContent[]>> {
  return apiGet<ResourceContent[]>(`/api/resources/contents/?topic=${topicId}`);
}

/**
 * İçerik oluştur
 */
export async function createContent(data: {
  topic: number;
  ad: string;
  content_type: string;
  sira: number;
  question_count?: number | null;
  difficulty?: string;
  page_start?: number | null;
  page_end?: number | null;
  estimated_minutes?: number | null;
  video_url?: string;
  aktif_mi?: boolean;
}): Promise<ApiResponse<ResourceContent>> {
  return apiPost<ResourceContent>('/api/resources/contents/', data);
}

/**
 * İçerik güncelle
 */
export async function updateContent(id: number, data: Partial<ResourceContent>): Promise<ApiResponse<ResourceContent>> {
  return apiPut<ResourceContent>(`/api/resources/contents/${id}/`, data);
}

/** İçerik kısmi güncelle (ör. yalnızca soru sayısı) */
export async function patchContent(
  id: number,
  data: Partial<ResourceContent>
): Promise<ApiResponse<ResourceContent>> {
  return apiPatch<ResourceContent>(`/api/resources/contents/${id}/`, data);
}

/**
 * İçerik sil
 */
export async function deleteContent(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`/api/resources/contents/${id}/`);
}

/**
 * Toplu test oluştur
 */
export async function bulkCreateTests(
  topicId: number,
  tests: { question_count: number; difficulty: string }[],
  startSira: number = 1
): Promise<ApiResponse<ResourceContent>[]> {
  const promises = tests.map((test, index) => {
    const testNumber = startSira + index;
    return createContent({
      topic: topicId,
      ad: `Test ${testNumber}`,
      content_type: 'TEST_SET',
      sira: testNumber,
      question_count: test.question_count,
      difficulty: test.difficulty,
      aktif_mi: true,
    });
  });
  return Promise.all(promises);
}

// ═══════════════════════════════════════════════════════
// API - Öğrenci Kaynak Havuzu (Student Resources)
// ═══════════════════════════════════════════════════════

/**
 * Öğrenci listesini getir (kaynak istatistikleriyle)
 */
export async function fetchStudentResourceList(): Promise<ApiResponse<StudentWithResources[]> & { kpi?: StudentResourceKPI }> {
  const response = await apiGet<StudentWithResources[]>('/api/student-resources/assignments/student_list/');
  return {
    ...response,
    kpi: response.kpi as StudentResourceKPI | undefined,
  };
}

/**
 * Öğrenci kaynak detayı (derse göre gruplu)
 */
export async function fetchStudentResourceDetail(studentId: number | string): Promise<ApiResponse<StudentResourceDetail>> {
  return apiGet<StudentResourceDetail>(`/api/student-resources/assignments/student_detail/?student_id=${studentId}`);
}

export type RoutineQuotaKind = 'PARAGRAF' | 'PROBLEM';

export interface StudentRoutineQuota {
  id: number;
  student: number;
  kind: RoutineQuotaKind;
  kind_display: string;
  daily_question_count: number;
  weekly_question_count: number;
  resource_book: number;
  resource_book_name: string;
  resource_publisher: string;
  resource_type_kod: string;
  source_assignment: number | null;
  status: 'ACTIVE' | 'BOOK_FINISHED' | 'PAUSED';
  status_display: string;
  started_on: string;
  finished_on: string | null;
  planned_days: number;
  planned_question_total: number;
  has_pending_assignment: boolean;
}

export interface RoutineQuotaBookOption {
  id: number;
  ad: string;
  yayinevi: string;
  ders_id: number;
  ders_ad: string;
  kind: RoutineQuotaKind;
}

export interface LastQuotaDefault {
  kind: RoutineQuotaKind;
  resource_book: number | null;
  resource_book_name: string;
  daily_question_count: number;
  weekly_question_count: number;
}

export type LastQuotaDefaults = Record<RoutineQuotaKind, LastQuotaDefault | null>;

export async function fetchLastQuotaDefaults(
  studentId: number,
): Promise<ApiResponse<LastQuotaDefaults>> {
  return apiGet<LastQuotaDefaults>(
    `/api/coaching/manual-assignments/assignments/last_quota_defaults/?student_id=${studentId}`,
  );
}

export async function fetchStudentRoutineQuotas(
  studentId: number,
): Promise<ApiResponse<StudentRoutineQuota[]>> {
  return apiGet<StudentRoutineQuota[]>(
    `/api/student-resources/routine-quotas/?student_id=${studentId}`,
  );
}

export async function upsertStudentRoutineQuota(data: {
  student: number;
  kind: RoutineQuotaKind;
  daily_question_count: number;
  resource_book: number;
  started_on?: string;
}): Promise<ApiResponse<StudentRoutineQuota>> {
  return apiPost<StudentRoutineQuota>('/api/student-resources/routine-quotas/', data);
}

export async function markRoutineQuotaFinished(
  quotaId: number,
  finishedOn?: string,
): Promise<ApiResponse<StudentRoutineQuota>> {
  return apiPost<StudentRoutineQuota>(
    `/api/student-resources/routine-quotas/${quotaId}/mark_finished/`,
    finishedOn ? { finished_on: finishedOn } : {},
  );
}

export async function finishRoutineQuotaBook(data: {
  student_id: number;
  resource_book?: number;
  assignment_id?: number;
  finished_on?: string;
}): Promise<ApiResponse<StudentRoutineQuota | { assignment_id: number; status: string }>> {
  return apiPost('/api/student-resources/routine-quotas/finish_book/', data);
}

export async function fetchRoutineQuotaBooks(
  kind: RoutineQuotaKind,
  studentId?: number,
): Promise<ApiResponse<RoutineQuotaBookOption[]>> {
  const qs = new URLSearchParams({ kind });
  if (studentId) qs.set('student_id', String(studentId));
  return apiGet<RoutineQuotaBookOption[]>(
    `/api/student-resources/routine-quotas/available_books/?${qs.toString()}`,
  );
}

/**
 * Öğrenci kaynak atamasını güncelle (PUT)
 */
export async function updateStudentResourceAssignment(
  id: number,
  data: {
    status?: string;
    ownership_type?: string;
    due_date?: string | null;
    notes?: string;
  }
): Promise<ApiResponse<StudentResourceAssignment>> {
  return apiPut<StudentResourceAssignment>(`/api/student-resources/assignments/${id}/`, data);
}

/**
 * Öğrenci kaynak atamasını kısmi güncelle (PATCH)
 */
export async function patchStudentResourceAssignment(
  id: number,
  data: {
    status?: string;
    ownership_type?: string;
    due_date?: string | null;
    progress_percent?: number;
    notes?: string;
  }
): Promise<ApiResponse<StudentResourceAssignment>> {
  return apiPatch<StudentResourceAssignment>(`/api/student-resources/assignments/${id}/`, data);
}

/**
 * Atama için uygun kaynakları getir
 */
export async function fetchAvailableResources(params: {
  lesson_ids?: number | number[];
  student_ids: number | number[];
  exclude_assigned?: boolean;
  acquisition_info?: boolean;
  limit?: number;
}): Promise<ApiResponse<AvailableResource[]>> {
  const searchParams = new URLSearchParams();
  if (params.lesson_ids !== undefined) {
    const lessonIds = Array.isArray(params.lesson_ids)
      ? params.lesson_ids.join(',')
      : String(params.lesson_ids);
    if (lessonIds) searchParams.set('lesson_ids', lessonIds);
  }
  const studentIds = Array.isArray(params.student_ids) ? params.student_ids.join(',') : String(params.student_ids);
  searchParams.set('student_ids', studentIds);
  if (params.exclude_assigned) {
    searchParams.set('exclude_assigned', 'true');
  }
  if (params.acquisition_info) {
    searchParams.set('acquisition_info', 'true');
  }
  if (params.limit != null) {
    searchParams.set('limit', String(params.limit));
  }
  return apiGet<AvailableResource[]>(`/api/student-resources/assignments/available_resources/?${searchParams}`);
}

/**
 * Öğrenci kaynak atamasını sil
 */
export async function deleteStudentResourceAssignment(id: number): Promise<ApiResponse<void>> {
  const result = await apiDelete<void>(`/api/student-resources/assignments/${id}/`);
  if (result.success) {
    notifyResourcesChanged({ type: "pool-unassign" });
  }
  return result;
}

/**
 * Toplu kaynak atama
 */
export async function bulkAssignResources(data: {
  student_ids: number[];
  resource_book_ids: number[];
  ownership_type?: string;
  due_date?: string | null;
  notes?: string;
}): Promise<ApiResponse<{ created: number; skipped: number; errors: string[] }>> {
  const result = await apiPost<{ created: number; skipped: number; errors: string[] }>(
    '/api/student-resources/assignments/bulk_assign/',
    data,
  );
  if (result.success && (result.data?.created ?? 0) > 0) {
    notifyResourcesChanged({ type: "pool-assign" });
  }
  return result;
}

/**
 * Öğrenci satın alma listesi oluştur
 */
export async function createPurchaseList(data: {
  student_id: number;
  ownership_type?: string;
  title?: string;
}): Promise<ApiResponse<{ id: number; items: unknown[] }>> {
  return apiPost<{ id: number; items: unknown[] }>('/api/student-resources/purchase-lists/create_for_student/', data);
}

export async function createPurchaseListFromLibrary(data: {
  student_id: number;
  list_type: 'PURCHASE' | 'INSTITUTION';
  title?: string;
  notes?: string;
  stationery_name?: string;
  stationery_address?: string;
  default_source_note?: string;
  items: { resource_book_id: number; quantity?: number; source_note?: string }[];
}): Promise<ApiResponse<{ id: number }>> {
  return apiPost<{ id: number }>('/api/student-resources/purchase-lists/create_from_library/', data);
}

export async function updatePurchaseListItemStatus(
  itemId: number,
  itemStatus: 'RECEIVED' | 'NOT_RECEIVED' | 'CANCELLED',
): Promise<ApiResponse<{ id: number; item_status: string }>> {
  return apiPost<{ id: number; item_status: string }>(
    `/api/student-resources/purchase-lists/items/${itemId}/set_status/`,
    { item_status: itemStatus },
  );
}

// ═══════════════════════════════════════════════════════
// API - Manuel Ödev Atama (Manual Assignments)
// ═══════════════════════════════════════════════════════

const PACKAGES_URL = '/api/coaching/manual-assignments/packages/';

/**
 * Ödev paketi listesini getir
 */
export async function fetchAssignmentPackages(): Promise<ApiResponse<AssignmentPackage[]>> {
  return apiGet<AssignmentPackage[]>(PACKAGES_URL);
}

/**
 * Ödev paketi detayını getir
 */
export async function fetchAssignmentPackage(id: number): Promise<ApiResponse<AssignmentPackage>> {
  return apiGet<AssignmentPackage>(`${PACKAGES_URL}${id}/`);
}

/**
 * Ödev paketi oluştur
 */
export async function createAssignmentPackage(
  data: AssignmentPackageCreateUpdate
): Promise<ApiResponse<AssignmentPackage>> {
  return apiPost<AssignmentPackage>(PACKAGES_URL, data);
}

/**
 * Ödev paketi güncelle
 */
export async function updateAssignmentPackage(
  id: number,
  data: AssignmentPackageCreateUpdate
): Promise<ApiResponse<AssignmentPackage>> {
  return apiPut<AssignmentPackage>(`${PACKAGES_URL}${id}/`, data);
}

/**
 * Ödev paketi sil (soft delete)
 */
export async function deleteAssignmentPackage(id: number): Promise<ApiResponse<void>> {
  return apiDelete<void>(`${PACKAGES_URL}${id}/`);
}

/**
 * Ödev paketini kopyala
 */
export async function duplicateAssignmentPackage(id: number): Promise<ApiResponse<AssignmentPackage>> {
  return apiPost<AssignmentPackage>(`${PACKAGES_URL}${id}/duplicate/`, {});
}

/**
 * Ödev paketi kullanım sayısını artır
 */
export async function incrementPackageUsage(id: number): Promise<ApiResponse<AssignmentPackage>> {
  return apiPost<AssignmentPackage>(`${PACKAGES_URL}${id}/increment_usage/`, {});
}

/**
 * Ödev listesini getir
 */
export interface FetchAssignmentsResult extends ApiResponse<ManualAssignment[]> {
  count?: number;
  next?: string | null;
  previous?: string | null;
}

export async function fetchAssignments(params?: {
  student_id?: number;
  coach_id?: number;
  status?: string;
  risk_status?: string;
  /** Kontrol günü bugün olan ödevler (due_date = bugün) */
  due_today?: boolean;
  /** Kontrol günü penceresi: today | tomorrow | next_7_days */
  due_range?: "today" | "tomorrow" | "next_7_days";
  /** Yönetici tarafından koça açılmış, yeni kontrol tarihi bekleyen ödevler */
  opened_for_coach?: boolean;
  unlock_requested?: boolean;
  /** Takvim: kontrol günü aralığı (YYYY-MM-DD) */
  due_from?: string;
  due_to?: string;
  /** Öğrenci/ödev/koç adında arama (backend `icontains`) */
  q?: string;
  /** Verilirse backend sayfalama devreye girer (yoksa tüm liste döner) */
  page?: number;
  page_size?: number;
  sort?: "created" | "due_date" | "progress" | "student";
  direction?: "asc" | "desc";
}): Promise<FetchAssignmentsResult> {
  const searchParams = new URLSearchParams();
  if (params?.student_id) searchParams.append('student_id', String(params.student_id));
  if (params?.coach_id) searchParams.append('coach_id', String(params.coach_id));
  if (params?.status) searchParams.append('status', params.status);
  if (params?.risk_status) searchParams.append('risk_status', params.risk_status);
  if (params?.due_today) searchParams.append('due_today', '1');
  if (params?.due_range) searchParams.append('due_range', params.due_range);
  if (params?.opened_for_coach) searchParams.append('opened_for_coach', '1');
  if (params?.unlock_requested) searchParams.append('unlock_requested', '1');
  if (params?.due_from) searchParams.append('due_from', params.due_from);
  if (params?.due_to) searchParams.append('due_to', params.due_to);
  if (params?.q) searchParams.append('q', params.q);
  if (params?.page) searchParams.append('page', String(params.page));
  if (params?.page_size) searchParams.append('page_size', String(params.page_size));
  if (params?.sort) searchParams.append('sort', params.sort);
  if (params?.direction) searchParams.append('direction', params.direction);

  const qs = searchParams.toString();
  const path = qs
    ? `/api/coaching/manual-assignments/assignments/?${qs}`
    : '/api/coaching/manual-assignments/assignments/';
  return apiGet<ManualAssignment[]>(path) as Promise<FetchAssignmentsResult>;
}

export interface AssignmentListStats {
  total: number;
  draft: number;
  assigned: number;
  in_progress: number;
  completed: number;
  overdue: number;
  at_risk: number;
  /** Kontrol günü bugün olan aktif ödev sayısı */
  due_today?: number;
  /** Kontrol günü yarın olan aktif ödev sayısı */
  due_tomorrow?: number;
  /** Önümüzdeki 7 gün içinde kontrol günü olan aktif ödev sayısı */
  due_next_7_days?: number;
  /** Yönetici tarafından koça açılmış ödev sayısı */
  opened_for_coach?: number;
  unlock_requested?: number;
}

/**
 * Ödev Kontrol liste sayfası üst filtre çipleri — aktif filtreden bağımsız toplamlar.
 */
export async function fetchAssignmentsStats(): Promise<ApiResponse<AssignmentListStats>> {
  return apiGet<AssignmentListStats>('/api/coaching/manual-assignments/assignments/stats/');
}

export interface KontrolBadgeData {
  /** Menü rozeti: kontrol günü bugün olan ödev sayısı */
  count: number;
  due_today?: number;
  overdue: number;
  pending: number;
}

/**
 * Ödev Kontrol sidebar badge (kontrol günü bugün) + geciken/bekleyen özet
 */
export async function fetchKontrolBadge(): Promise<ApiResponse<KontrolBadgeData>> {
  const h = getContextHeaders();
  const key = `kontrol_badge:${h['X-Kurum-ID'] || ''}:${h['X-Sube-ID'] || ''}:${h['X-EgitimYili-ID'] || ''}`;
  return dedupeAsync(key, () =>
    apiGet<KontrolBadgeData>('/api/coaching/manual-assignments/assignments/kontrol_badge/'),
  );
}

/**
 * Ödev detayını getir
 */
export async function fetchAssignmentDetail(
  id: number,
  options?: { printToken?: string; signal?: AbortSignal },
): Promise<ApiResponse<ManualAssignment>> {
  const headers: Record<string, string> = {};
  if (options?.printToken) {
    headers["X-Print-Token"] = options.printToken;
  }
  return apiGet<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${id}/`,
    { headers, signal: options?.signal },
  );
}

/**
 * Ödev oluştur
 */
export function fetchAssignmentCapabilities() {
  return apiGet<{ operation_ledger_enabled: boolean }>('/api/coaching/manual-assignments/assignments/capabilities/');
}

export async function createAssignment(data: AssignmentCreatePayload, idempotencyKey?: string): Promise<ApiResponse<ManualAssignment>> {
  const result = await apiPost<ManualAssignment>('/api/coaching/manual-assignments/assignments/', data, { headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {} });
  if (result.success) {
    notifyResourcesChanged({ type: "assignment-create" });
  }
  return result;
}

export interface AssignmentCreateItemResult {
  key: string;
  success: boolean;
  data?: ManualAssignment;
  error?: string;
}

export async function batchCreateAssignments(items: { key: string; payload: AssignmentCreatePayload }[]) {
  const result = await apiPost<AssignmentCreateItemResult[]>('/api/coaching/manual-assignments/assignments/batch-create/', { items });
  if (result.success) notifyResourcesChanged({ type: "assignment-create" });
  return result;
}

/**
 * Ödev güncelle
 */
export async function updateAssignment(id: number, data: Partial<AssignmentCreatePayload>): Promise<ApiResponse<ManualAssignment>> {
  const result = await apiPut<ManualAssignment>(`/api/coaching/manual-assignments/assignments/${id}/`, data);
  if (result.success) {
    notifyResourcesChanged({ type: "assignment-create" });
  }
  return result;
}

/**
 * Ödev sil (soft delete — silme sebebi zorunlu)
 */
export async function deleteAssignment(
  id: number,
  data: { deletion_reason: string }
): Promise<ApiResponse<void>> {
  return apiDelete<void>(`/api/coaching/manual-assignments/assignments/${id}/`, {
    body: JSON.stringify(data),
  });
}

/**
 * Silinmiş ödev arşivi (admin)
 */
export interface DeletedAssignmentRow {
  id: number;
  student: number;
  student_name: string;
  title: string;
  coach: number | null;
  coach_name: string | null;
  deleted_by: number | null;
  deleted_by_name: string | null;
  deleted_at: string | null;
  deletion_reason: string;
}

export async function fetchDeletedAssignments(): Promise<ApiResponse<DeletedAssignmentRow[]>> {
  return apiGet<DeletedAssignmentRow[]>(
    '/api/coaching/manual-assignments/assignments/deleted_assignments/'
  );
}

/**
 * Yanlışlıkla silinen ödevi geri yükle (yalnızca admin)
 */
export async function restoreAssignment(id: number): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${id}/restore/`,
    {}
  );
}

/**
 * Öğrenciye ait ödevleri getir
 */
export async function fetchStudentAssignments(studentId: number): Promise<ApiResponse<ManualAssignment[]>> {
  return apiGet<ManualAssignment[]>(`/api/coaching/manual-assignments/assignments/student_assignments/?student_id=${studentId}`);
}

export interface StudentAssignmentStats {
  total: number;
  draft: number;
  assigned: number;
  in_progress: number;
  completed: number;
  overdue: number;
  at_risk: number;
}

/**
 * Öğrencinin ödev özet istatistikleri (görüşme/plan ekranlarında hızlı bağlam için).
 */
export async function fetchStudentAssignmentStats(
  studentId: number
): Promise<ApiResponse<StudentAssignmentStats>> {
  const res = await fetchStudentAssignments(studentId);
  if (!res.success) return { ...res, data: undefined };
  const stats = (res as unknown as { stats?: StudentAssignmentStats }).stats;
  return {
    success: true,
    data: stats || {
      total: 0, draft: 0, assigned: 0, in_progress: 0, completed: 0, overdue: 0, at_risk: 0,
    },
  };
}


/**
 * Ödev risk durumunu güncelle
 */
export async function updateAssignmentRiskStatus(
  assignmentId: number,
  riskStatus: string
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/update_risk_status/`,
    { risk_status: riskStatus }
  );
}

/**
 * Taslak ödevi öğrenciye ata
 */
export async function assignAssignment(assignmentId: number): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/assign/`,
    {}
  );
}

/**
 * Ödev teslim tarihini ertele
 */
export async function postponeAssignment(
  assignmentId: number,
  data: { new_due_date: string; reason?: string }
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/postpone/`,
    data
  );
}

/**
 * Kontrol günü geçmiş ödevi yönetici yeniden aktif eder (erteleme hakkı tüketilmez).
 */
export async function reactivateAssignment(
  assignmentId: number,
  data: { new_due_date: string; reason?: string }
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/reactivate/`,
    data
  );
}

/**
 * Kontrol tarihi geçmiş ödevi yönetici koça açar (yeni tarih koç tarafından seçilir).
 */
export async function openAssignmentForCoach(
  assignmentId: number,
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/open_for_coach/`,
    {}
  );
}

/**
 * Koça açılmış / gecikmiş ödev için yeni kontrol tarihi (erteleme hakkı tüketilmez).
 */
export async function setAssignmentControlDate(
  assignmentId: number,
  data: { new_due_date: string; reason?: string }
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/set_control_date/`,
    data
  );
}

/**
 * Koç, kontrol günü geçmiş kilitli ödev için yöneticiye kilit açma talebi gönderir.
 */
export async function requestAssignmentUnlock(
  assignmentId: number,
  reason = ""
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/request_unlock/`,
    { reason }
  );
}

/**
 * Yönetici birden fazla gecikmiş/kilitli ödevi tek seferde koça açar.
 */
export async function bulkOpenAssignmentsForCoach(
  ids: number[]
): Promise<ApiResponse<{ updated_count: number; skipped_count: number; updated_ids: number[] }>> {
  return apiPost(
    `/api/coaching/manual-assignments/assignments/bulk_open_for_coach/`,
    { ids }
  );
}

/**
 * Yönetici birden fazla gecikmiş/kilitli ödeve tek seferde yeni kontrol tarihi verir.
 */
export async function bulkSetAssignmentsControlDate(data: {
  ids: number[];
  new_due_date: string;
  reason?: string;
}): Promise<ApiResponse<{ updated_count: number; skipped_count: number; updated_ids: number[] }>> {
  return apiPost(
    `/api/coaching/manual-assignments/assignments/bulk_set_control_date/`,
    data
  );
}

/**
 * Kurum bazlı ödev kontrol kilit tolerans süresini (gün) oku / güncelle.
 */
export async function getAssignmentControlLockSettings(): Promise<
  ApiResponse<{ grace_days: number; can_edit: boolean }>
> {
  return apiGet(`/api/coaching/manual-assignments/assignments/lock_settings/`);
}

export async function updateAssignmentControlLockSettings(
  graceDays: number
): Promise<ApiResponse<{ grace_days: number; can_edit: boolean }>> {
  return apiPatch(`/api/coaching/manual-assignments/assignments/lock_settings/`, {
    grace_days: graceDays,
  });
}

/**
 * Geç teslim notunu güncelle
 */
export async function updateLateNote(
  assignmentId: number,
  lateSubmissionNote: string
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/update_late_note/`,
    { late_submission_note: lateSubmissionNote }
  );
}

/**
 * Tüm görevleri yapmadı olarak işaretle
 */
export async function markAllNotDone(
  assignmentId: number,
  data: { reason: string; note?: string }
): Promise<ApiResponse<ManualAssignment>> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/mark_all_not_done/`,
    data
  );
}

/**
 * Görev tamamlanma durumunu güncelle (Yaptı/Yapmadı/Eksik)
 */
export async function updateTaskCompletionStatus(
  taskId: number,
  data: {
    completion_status: string;
    task_completion_percent?: number;
    completed_question_count?: number;
    coach_evaluation_note?: string;
  }
): Promise<ApiResponse<AssignmentTask> & { assignment_summary?: Partial<ManualAssignment> }> {
  return apiPost<AssignmentTask>(
    `/api/coaching/manual-assignments/tasks/${taskId}/update_task_status/`,
    data
  );
}

export function batchUpdateTaskCompletionStatus(taskIds: number[], completionStatus: "DONE" | "NOT_DONE") {
  return apiPost<{ tasks: AssignmentTask[]; assignment_summary: Partial<ManualAssignment> }>(
    '/api/coaching/manual-assignments/tasks/batch-status/',
    { task_ids: taskIds, completion_status: completionStatus },
  );
}

/**
 * Görev değerlendirmesini sıfırla
 */
export async function resetTaskCompletionStatus(
  taskId: number
): Promise<ApiResponse<AssignmentTask> & { assignment_summary?: Partial<ManualAssignment> }> {
  return apiPost<AssignmentTask>(
    `/api/coaching/manual-assignments/tasks/${taskId}/reset_task_status/`,
    {}
  );
}

/**
 * Tüm değerlendirilmiş görevleri sıfırla
 */
export async function resetAllTaskCompletionStatuses(
  assignmentId: number
): Promise<ApiResponse<ManualAssignment> & { reset_count?: number }> {
  return apiPost<ManualAssignment>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/reset_all_tasks/`,
    {}
  );
}

/**
 * Görev değerlendirme notunu güncelle (durum değiştirmeden)
 */
export async function updateTaskEvaluationNote(
  taskId: number,
  note: string
): Promise<ApiResponse<AssignmentTask>> {
  return apiPost<AssignmentTask>(
    `/api/coaching/manual-assignments/tasks/${taskId}/evaluation_note/`,
    { coach_evaluation_note: note }
  );
}

export interface ContentTaskHistoryItem {
  content_id: number;
  completion_status: 'PENDING' | 'DONE' | 'NOT_DONE' | 'PARTIAL';
  task_completion_percent: number;
  completed_question_count: number;
  question_count: number;
  assignment_id: number;
  assignment_title: string;
  assignment_status: string;
  evaluated_at: string | null;
  unit_id?: number | null;
  book_id?: number | null;
}

export type ContentTaskHistory = Record<number, ContentTaskHistoryItem>;

export interface ScopeCompletionProgress {
  assigned: number;
  percent: number;
  total?: number;
}

export interface ContentTaskHistoryResponse {
  /** content_id → geçmiş */
  contents: ContentTaskHistory;
  by_book: Record<number, ScopeCompletionProgress>;
  by_unit: Record<number, ScopeCompletionProgress>;
}

function parseScopeMap(raw: unknown): Record<number, ScopeCompletionProgress> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<number, ScopeCompletionProgress> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const id = Number(k);
    if (!Number.isFinite(id) || !v || typeof v !== "object") continue;
    const row = v as { assigned?: unknown; percent?: unknown; total?: unknown };
    out[id] = {
      assigned: Number(row.assigned) || 0,
      percent: Number(row.percent) || 0,
      total: row.total != null ? Number(row.total) || 0 : undefined,
    };
  }
  return out;
}

/**
 * Öğrencinin content bazlı görev geçmişi + kitap/ünite bitirme özetleri
 */
export async function fetchContentTaskHistory(
  studentId: number
): Promise<ApiResponse<ContentTaskHistoryResponse>> {
  const res = await apiGet<ContentTaskHistory>(
    `/api/coaching/manual-assignments/assignments/content_task_history/?student_id=${studentId}`
  );
  if (!res.success) {
    return { ...res, data: { contents: {}, by_book: {}, by_unit: {} } };
  }
  const extra = res as ApiResponse<ContentTaskHistory> & {
    by_book?: unknown;
    by_unit?: unknown;
  };
  return {
    ...res,
    data: {
      contents: (res.data || {}) as ContentTaskHistory,
      by_book: parseScopeMap(extra.by_book),
      by_unit: parseScopeMap(extra.by_unit),
    },
  };
}

export interface OgrenciBrief {
  id: number;
  ad: string;
  soyad: string;
  profil_foto?: string | null;
  sinif_ad?: string;
  ogrenci_no?: string;
  okul_no?: string;
  numara?: string;
}

function normalizeOgrenciBrief(row: OgrenciBrief): OgrenciBrief {
  const numara = row.numara || row.okul_no || row.ogrenci_no || undefined;
  return { ...row, numara };
}

function extractOgrenciListPayload(
  response: ApiResponse<OgrenciBrief[] | Record<string, unknown>> & {
    ogrenciler?: OgrenciBrief[];
    total_pages?: number;
    total_count?: number;
  },
): { list: OgrenciBrief[]; totalPages: number } {
  let list: OgrenciBrief[] = [];
  if (Array.isArray(response.ogrenciler)) {
    list = response.ogrenciler;
  } else if (Array.isArray(response.data)) {
    list = response.data;
  } else if (response.data && typeof response.data === 'object') {
    const obj = response.data as Record<string, unknown>;
    const nested = obj.ogrenciler ?? obj.results;
    if (Array.isArray(nested)) list = nested as OgrenciBrief[];
  }
  const fromBody =
    response.data && typeof response.data === 'object' && !Array.isArray(response.data)
      ? (response.data as Record<string, unknown>)
      : {};
  const totalPages = Number(
    response.total_pages ?? fromBody.total_pages ?? 1,
  ) || 1;
  return { list: list.map(normalizeOgrenciBrief), totalPages };
}

/**
 * Öğrenci listesini getir (ödev verme ekranı).
 * `/ogrenciler/api/list/` varsayılan 25 kayıt döner — tüm aktif öğrenciler için sayfaları dolaşır.
 */
export async function fetchOgrenciList(): Promise<ApiResponse<OgrenciBrief[]>> {
  const pageSize = 100;
  const collected: OgrenciBrief[] = [];
  let page = 1;
  let totalPages = 1;

  do {
    const response = await apiGet<OgrenciBrief[] | Record<string, unknown>>(
      `/ogrenciler/api/list/?durum=aktif&page=${page}&page_size=${pageSize}`,
    );
    if (!response.success) {
      if (collected.length) return { success: true, data: collected };
      return { ...response, data: [] };
    }
    const parsed = extractOgrenciListPayload(response);
    collected.push(...parsed.list);
    totalPages = parsed.totalPages;
    page += 1;
  } while (page <= totalPages);

  return { success: true, data: collected };
}

/**
 * Öğrenciye atanmış kaynakları getir
 */
export async function fetchStudentResourcesByStudent(
  studentId: number
): Promise<ApiResponse<StudentResourceAssignment[]>> {
  return apiGet<StudentResourceAssignment[]>(
    `/api/student-resources/assignments/?student=${studentId}`
  );
}

/** @alias fetchDersler */
export const fetchLessons = fetchDersler;

export interface AssignmentReportData extends ManualAssignment {
  report_summary?: Record<string, unknown>;
  student_info?: { id: number; ad: string; soyad: string; profil_foto?: string | null };
}

export interface AssignmentReportOverallStats {
  total_assignments: number;
  completed_assignments: number;
  in_progress_assignments: number;
  overdue_assignments: number;
  full_assignments: number;
  partial_assignments: number;
  not_brought_assignments: number;
  not_done_assignments: number;
  other_non_submission_assignments: number;
  pending_evaluations: number;
  evaluated_assignments: number;
  assignment_success_percent: number;
  total_tasks_all: number;
  done_tasks_all: number;
  partial_tasks_all: number;
  not_done_tasks_all: number;
  pending_tasks_all: number;
  total_questions_all: number;
  completed_questions_all: number;
  total_pages_all: number;
  completed_pages_all: number;
  overall_completion_percent: number;
  assignment_completion_percent: number;
  question_completion_percent_all: number;
}

export interface AssignmentReportResponse {
  data: AssignmentReportData;
  overall_stats: AssignmentReportOverallStats;
  topic_cumulative: Record<string, unknown>[];
  book_cumulative: Record<string, unknown>[];
  lesson_cumulative: Record<string, unknown>[];
  recent_trend: Record<string, unknown>[];
}

/**
 * Ödev sonuç raporu verilerini getir
 */
export async function fetchAssignmentReport(
  assignmentId: number | string,
  options?: { printToken?: string },
): Promise<ApiResponse<AssignmentReportData> & Partial<Omit<AssignmentReportResponse, 'data'>>> {
  const headers: Record<string, string> = {};
  if (options?.printToken) {
    headers["X-Print-Token"] = options.printToken;
  }
  const response = await apiGet<AssignmentReportData>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/report/`,
    Object.keys(headers).length ? { headers } : {},
  );
  return response as ApiResponse<AssignmentReportData> & Partial<Omit<AssignmentReportResponse, 'data'>>;
}

export type AssignmentNotifyType = 'plan' | 'report';

export interface AssignmentNotifySendHistory {
  sent_at: string;
  status: string;
}

export interface AssignmentNotifyRecipient {
  recipient_type: 'veli' | 'ogrenci';
  ogrenci_id: number;
  veli_id: number | null;
  display_name: string;
  telefon: string;
  body: string;
  skip_reason?: string;
  send_count?: number;
  last_sent_at?: string | null;
  send_history?: AssignmentNotifySendHistory[];
}

export interface AssignmentNotifyPreviewData {
  notify_type: AssignmentNotifyType;
  assignment_id: number;
  assignment_title: string;
  student_name: string;
  pdf_title: string;
  /** document = serbest PDF; meta_template = Meta DOCUMENT-header şablonu */
  send_mode?: 'document' | 'meta_template';
  meta_template_veli?: string;
  meta_template_ogrenci?: string;
  operation_ledger_enabled?: boolean;
  recipients: AssignmentNotifyRecipient[];
}

export async function previewAssignmentNotify(
  assignmentId: number,
  notifyType: AssignmentNotifyType,
  signal?: AbortSignal,
): Promise<ApiResponse<AssignmentNotifyPreviewData>> {
  return withRequestTimeout((boundedSignal) => apiGet<AssignmentNotifyPreviewData>(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/notify-preview/?type=${notifyType}`, { signal: boundedSignal },
  ), 20000, signal);
}

export async function renderAssignmentReportPdf(
  assignmentId: number,
  reportHtml: string,
  notifyType: AssignmentNotifyType,
): Promise<Blob> {
  const endpoint = `/api/coaching/manual-assignments/assignments/${assignmentId}/render-report-pdf/`;
  const url = typeof window !== "undefined" && endpoint.startsWith("/api/")
    ? endpoint
    : `${process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000"}${endpoint}`;

  const contextHeaders: Record<string, string> = {};
  if (typeof window !== "undefined") {
    const kurumId = localStorage.getItem("3k_active_kurum");
    if (kurumId) {
      try {
        const parsed = JSON.parse(kurumId);
        contextHeaders["X-Kurum-ID"] = String(parsed?.id ?? parsed);
      } catch {
        contextHeaders["X-Kurum-ID"] = kurumId;
      }
    }
    const cookies = document.cookie.split(";");
    for (const cookie of cookies) {
      const [name, value] = cookie.trim().split("=");
      if (name === "lms_csrftoken") contextHeaders["X-CSRFToken"] = value;
    }
  }

  const res = await fetch(url, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...contextHeaders,
    },
    body: JSON.stringify({ report_html: reportHtml, notify_type: notifyType }),
  });

  if (!res.ok) {
    const contentType = res.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const data = await res.json();
      throw new Error(extractApiError(data, res, "PDF oluşturulamadı"));
    }
    throw new Error(`PDF oluşturulamadı (${res.status})`);
  }
  return res.blob();
}

/** Sunucuda yeniden üretilen plan/rapor PDF'ini indir (gönderim sonrası da erişilebilir). */
export async function downloadAssignmentServerPdf(
  assignmentId: number,
  notifyType: AssignmentNotifyType,
  orientation: "portrait" | "landscape" = "portrait",
): Promise<void> {
  const path =
    notifyType === "report"
      ? `/api/coaching/manual-assignments/assignments/${assignmentId}/report-pdf/?orientation=${orientation}`
      : `/api/coaching/manual-assignments/assignments/${assignmentId}/plan-pdf/?orientation=${orientation}`;
  const url =
    typeof window !== "undefined" && path.startsWith("/api/")
      ? path
      : `${process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:8000"}${path}`;

  const { blob, cd } = await withRequestTimeout(async (signal) => {
    const res = await fetch(url, {
      method: "GET", credentials: "include", headers: getContextHeaders(), signal,
    });
    if (!res.ok) {
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await res.json();
        throw new Error(extractApiError(data, res, "PDF indirilemedi"));
      }
      throw new Error(`PDF indirilemedi (${res.status})`);
    }
    return { blob: await res.blob(), cd: res.headers.get("Content-Disposition") || "" };
  }, 120000);
  const match = /filename="?([^";]+)"?/i.exec(cd);
  const filename =
    match?.[1] ||
    (notifyType === "report"
      ? `odev-rapor-${assignmentId}.pdf`
      : `odev-plani-${assignmentId}.pdf`);

  const { downloadPdfBlob } = await import("@/lib/download-file");
  await downloadPdfBlob(blob, filename);
}

export interface AssignmentNotifyJob {
  job_id?: string;
  status?: string;
  error?: string;
  sent?: number;
  skipped?: number;
  errors?: string[];
  sent_details?: { recipient_type: string; display_name: string; telefon: string; message_status: string }[];
}

export function fetchAssignmentNotifyJob(assignmentId: number, jobId: string, signal?: AbortSignal) {
  return withRequestTimeout((boundedSignal) => apiGet<AssignmentNotifyJob>(`/api/coaching/manual-assignments/assignments/${assignmentId}/notify-job/?job_id=${encodeURIComponent(jobId)}`, { signal: boundedSignal }), 15000, signal);
}

export async function sendAssignmentNotify(
  assignmentId: number,
  payload: {
    notify_type: AssignmentNotifyType;
    idempotency_key?: string;
    async?: boolean;
    retry?: boolean;
    veli_ids?: number[];
    include_student?: boolean;
    /** Ekrandaki rapor/plan HTML'i — sunucuda vektörel PDF'e çevrilir (legacy) */
    report_html?: string;
    /** Hazır PDF — ödev planı için */
    pdf_blob?: Blob;
    pdf_filename?: string;
    orientation?: "portrait" | "landscape";
  },
): Promise<ApiResponse<AssignmentNotifyJob>> {
  if (payload.pdf_blob) {
    const form = new FormData();
    form.append("notify_type", payload.notify_type);
    form.append("veli_ids", JSON.stringify(payload.veli_ids ?? []));
    form.append("include_student", payload.include_student ? "true" : "false");
    const filename = payload.pdf_filename ?? (
      payload.notify_type === "report"
        ? `odev-rapor-${assignmentId}.pdf`
        : `odev-plani-${assignmentId}.pdf`
    );
    form.append("pdf", payload.pdf_blob, filename);
    return apiPostForm(
      `/api/coaching/manual-assignments/assignments/${assignmentId}/notify-send/`,
      form,
    );
  }

  return withRequestTimeout((signal) => apiPost(
    `/api/coaching/manual-assignments/assignments/${assignmentId}/notify-send/`,
    {
      notify_type: payload.notify_type,
      idempotency_key: payload.idempotency_key,
      async: payload.async,
      retry: payload.retry,
      veli_ids: payload.veli_ids,
      include_student: payload.include_student,
      report_html: payload.report_html,
      orientation: payload.orientation,
    }, { signal },
  ), payload.async ? 30000 : 120000);
}
