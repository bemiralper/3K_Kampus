/**
 * Coaching API Client
 * Koçluk modülü için API fonksiyonları
 */

import { apiGet, apiPost, apiFetch, ApiResponse, getContextHeaders, resolveApiUrl } from './api';
import { downloadPdfBlob } from './download-file';

// Types
export interface Coach {
  id: number;
  teacher: number;
  teacher_id: number;
  teacher_ad: string;
  teacher_soyad: string;
  teacher_full_name: string;
  teacher_fotograf?: string | null;
  capacity: number;
  is_active: boolean;
  is_coach: boolean;
  current_student_count: number;
  available_capacity: number;
  created_at: string;
  updated_at: string;
}

export interface CoachCreateUpdate {
  teacher_id?: number;  // Frontend'den gelen
  teacher?: number;      // Backend API format
  capacity: number;
  is_active: boolean;
  is_coach: boolean;
}

export interface CoachStats {
  current_student_count: number;
  available_capacity: number;
  active_assignments: number;
  pending_events: number;
  completed_events: number;
  total_events: number;
  gorev_bekleyen: number;
  gorev_geciken: number;
  gorev_tamamlanan: number;
}

export interface CoachStudent {
  id: number;
  student: number;
  student_id: number;
  student_ad: string;
  student_soyad: string;
  student_full_name: string;
  start_date: string;
  end_date: string | null;
  is_primary: boolean;
  created_at: string;
}

export interface CoachListResponse {
  results?: Coach[];
  count?: number;
}

// API Functions

/**
 * Koç listesini getir
 */
export async function fetchCoaches(params?: {
  search?: string;
  is_active?: boolean;
  is_coach?: boolean;
  ordering?: string;
  page?: number;
}): Promise<ApiResponse<Coach[]>> {
  const searchParams = new URLSearchParams();
  
  if (params?.search) searchParams.append('search', params.search);
  if (params?.is_active !== undefined) searchParams.append('is_active', String(params.is_active));
  if (params?.is_coach !== undefined) searchParams.append('is_coach', String(params.is_coach));
  if (params?.ordering) searchParams.append('ordering', params.ordering);
  if (params?.page) searchParams.append('page', String(params.page));
  
  const queryString = searchParams.toString();
  const url = `/api/coaching/coaches/${queryString ? `?${queryString}` : ''}`;
  
  const response = await apiGet<CoachListResponse | Coach[]>(url);
  
  // DRF pagination format veya direkt array
  if (response.success && response.data !== undefined) {
    return { ...response, data: normalizeCoachList(response.data) };
  }
  
  return { ...response, data: [] } as ApiResponse<Coach[]>;
}

/**
 * Koç detayını getir
 */
export async function fetchCoach(id: number): Promise<ApiResponse<Coach>> {
  return apiGet<Coach>(`/api/coaching/coaches/${id}/`);
}

/**
 * Yeni koç oluştur
 */
export async function createCoach(data: CoachCreateUpdate): Promise<ApiResponse<Coach>> {
  // Frontend'den teacher_id gelirse teacher'a dönüştür
  const payload = {
    teacher: data.teacher_id || data.teacher,
    capacity: data.capacity,
    is_active: data.is_active,
    is_coach: data.is_coach,
  };
  return apiPost<Coach>('/api/coaching/coaches/', payload);
}

/**
 * Koç güncelle
 */
export async function updateCoach(id: number, data: Partial<CoachCreateUpdate>): Promise<ApiResponse<Coach>> {
  // Frontend'den teacher_id gelirse teacher'a dönüştür
  const payload: Record<string, unknown> = {};
  if (data.teacher_id !== undefined || data.teacher !== undefined) {
    payload.teacher = data.teacher_id || data.teacher;
  }
  if (data.capacity !== undefined) payload.capacity = data.capacity;
  if (data.is_active !== undefined) payload.is_active = data.is_active;
  if (data.is_coach !== undefined) payload.is_coach = data.is_coach;
  
  return apiFetch<Coach>(`/api/coaching/coaches/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

/**
 * Koç sil
 */
export async function deleteCoach(id: number): Promise<ApiResponse<void>> {
  return apiFetch<void>(`/api/coaching/coaches/${id}/`, {
    method: 'DELETE',
  });
}

/**
 * Koç istatistiklerini getir
 */
export async function fetchCoachStats(id: number): Promise<ApiResponse<CoachStats>> {
  return apiGet<CoachStats>(`/api/coaching/coaches/${id}/stats/`);
}

/**
 * Koça atanmış öğrencileri getir
 */
export async function fetchCoachStudents(id: number, activeOnly: boolean = true): Promise<ApiResponse<CoachStudent[]>> {
  const url = `/api/coaching/coaches/${id}/students/?active_only=${activeOnly}`;
  return apiGet<CoachStudent[]>(url);
}


// ==================== ASSIGNMENT TYPES & API ====================

export interface Assignment {
  id: number;
  coach: number;
  coach_id: number;
  coach_full_name: string;
  coach_capacity: number;
  coach_current_count: number;
  student: number;
  student_id: number;
  student_ad: string;
  student_soyad: string;
  student_full_name: string;
  student_sinif: string | null;
  student_profil_foto?: string | null;
  start_date: string;
  end_date: string | null;
  end_reason?: string;
  end_reason_label?: string;
  is_primary: boolean;
  is_active?: boolean;
  created_at: string;
  updated_at: string;
}

export interface AssignmentCreate {
  coach: number;
  student: number;
  start_date?: string;
  is_primary?: boolean;
}

export interface BulkAssignData {
  coach_id: number;
  student_ids: number[];
  start_date?: string;
  is_primary?: boolean;
}

export interface CoachChangeData {
  student_id: number;
  new_coach_id: number;
  transfer_date?: string;
}

export interface CoachChangeResult {
  previous_assignment: Assignment | null;
  new_assignment: Assignment;
}

export interface AvailableStudent {
  id: number;
  ad: string;
  soyad: string;
  full_name: string;
  sinif?: string | null;
  seviye?: string | null;
  profil_foto?: string | null;
}

function normalizeStudentList(data: unknown): AvailableStudent[] {
  if (Array.isArray(data)) return data as AvailableStudent[];
  if (data && typeof data === 'object' && Array.isArray((data as { data?: AvailableStudent[] }).data)) {
    return (data as { data: AvailableStudent[] }).data;
  }
  return [];
}

function normalizeCoachList(data: unknown): Coach[] {
  if (Array.isArray(data)) return data as Coach[];
  if (data && typeof data === 'object') {
    const obj = data as { results?: Coach[]; data?: Coach[] };
    if (Array.isArray(obj.results)) return obj.results;
    if (Array.isArray(obj.data)) return obj.data;
  }
  return [];
}

export function normalizeAssignmentList(data: unknown): Assignment[] {
  if (Array.isArray(data)) return data as Assignment[];
  if (data && typeof data === 'object') {
    const obj = data as { results?: Assignment[]; data?: Assignment[] };
    if (Array.isArray(obj.results)) return obj.results;
    if (Array.isArray(obj.data)) return obj.data;
  }
  return [];
}

function isActiveAssignment(a: Assignment): boolean {
  if (typeof a.is_active === 'boolean') return a.is_active;
  return !a.end_date;
}

/**
 * Aktif koç seçimi.
 * - honorExplicitActiveCoach: API `active_coach` (null dahil) kesin kabul edilir.
 * - Aksi halde yalnızca end_date'siz / is_active satırlar.
 */
function pickActiveAssignment(
  assignments: Assignment[],
  activeCoach?: Assignment | null,
  options?: { honorExplicitActiveCoach?: boolean },
): Assignment | null {
  if (options?.honorExplicitActiveCoach) {
    return activeCoach ?? null;
  }
  if (activeCoach && isActiveAssignment(activeCoach)) return activeCoach;
  return (
    assignments.find((a) => a.is_primary && isActiveAssignment(a)) ??
    assignments.find((a) => isActiveAssignment(a)) ??
    null
  );
}

export function assignmentCoachName(assignment: Assignment | null | undefined): string {
  if (!assignment) return '';
  return assignment.coach_full_name?.trim() || 'Koç';
}

export function latestClosedAssignmentNote(assignments: Assignment[]): string | null {
  const latest = assignments
    .filter((item) => item.end_date && item.end_reason_label)
    .sort((a, b) => String(b.end_date).localeCompare(String(a.end_date)))[0];
  if (!latest?.end_reason_label) return null;
  const coach = latest.coach_full_name?.trim();
  return coach
    ? `${coach} ataması kapandı: ${latest.end_reason_label}`
    : `Son atama kapandı: ${latest.end_reason_label}`;
}

/**
 * Assignment listesini getir
 */
export async function fetchAssignments(params?: {
  coach_id?: number;
  student_id?: number;
  active_only?: boolean;
  is_primary?: boolean;
  search?: string;
  ordering?: string;
}): Promise<ApiResponse<Assignment[]>> {
  const searchParams = new URLSearchParams();
  
  if (params?.coach_id) searchParams.append('coach_id', String(params.coach_id));
  if (params?.student_id) searchParams.append('student_id', String(params.student_id));
  if (params?.active_only !== undefined) searchParams.append('active_only', String(params.active_only));
  if (params?.is_primary !== undefined) searchParams.append('is_primary', String(params.is_primary));
  if (params?.search) searchParams.append('search', params.search);
  if (params?.ordering) searchParams.append('ordering', params.ordering);
  
  const queryString = searchParams.toString();
  const url = `/api/coaching/assignments/${queryString ? `?${queryString}` : ''}`;
  
  const response = await apiGet<Assignment[] | { results?: Assignment[]; data?: Assignment[] }>(url);
  if (response.success && response.data !== undefined) {
    return { ...response, data: normalizeAssignmentList(response.data) };
  }
  return { ...response, data: [] };
}

/**
 * Öğrencinin aktif birincil koç atamasını getir.
 */
export async function fetchActiveCoachForStudent(
  studentId: number
): Promise<ApiResponse<Assignment | null>> {
  const historyRes = await fetchStudentCoachHistory(studentId);
  if (historyRes.success) {
    const assignments = normalizeAssignmentList(historyRes.data);
    const hasExplicitActiveCoach = Object.prototype.hasOwnProperty.call(
      historyRes,
      'active_coach',
    );
    const active = pickActiveAssignment(
      assignments,
      hasExplicitActiveCoach ? (historyRes.active_coach ?? null) : undefined,
      { honorExplicitActiveCoach: hasExplicitActiveCoach },
    );
    return {
      success: true,
      data: active,
      closed_note: active ? null : latestClosedAssignmentNote(assignments),
    };
  }

  const listRes = await fetchAssignments({ student_id: studentId, active_only: true });
  if (listRes.success) {
    return {
      success: true,
      data: pickActiveAssignment(listRes.data ?? [], null),
    };
  }

  return {
    success: false,
    error: historyRes.error || listRes.error || 'Koç bilgisi alınamadı',
    data: null,
  };
}

/**
 * Assignment detayını getir
 */
export async function fetchAssignment(id: number): Promise<ApiResponse<Assignment>> {
  return apiGet<Assignment>(`/api/coaching/assignments/${id}/`);
}

/**
 * Yeni assignment oluştur
 */
export async function createAssignment(data: AssignmentCreate): Promise<ApiResponse<Assignment>> {
  return apiPost<Assignment>('/api/coaching/assignments/', data);
}

/**
 * Assignment güncelle
 */
export async function updateAssignment(id: number, data: { end_date?: string; is_primary?: boolean }): Promise<ApiResponse<Assignment>> {
  return apiFetch<Assignment>(`/api/coaching/assignments/${id}/`, {
    method: 'PATCH',
    body: JSON.stringify(data),
  });
}

/**
 * Assignment sonlandır (soft delete)
 */
export async function removeAssignment(id: number): Promise<ApiResponse<void>> {
  return apiFetch<void>(`/api/coaching/assignments/${id}/`, {
    method: 'DELETE',
  });
}

/**
 * Toplu öğrenci atama
 */
export async function bulkAssignStudents(data: BulkAssignData): Promise<ApiResponse<{
  coach_id: number;
  assigned_count: number;
  new_student_count: number;
  available_capacity: number;
}>> {
  return apiPost('/api/coaching/assignments/bulk-assign/', data);
}

/**
 * Öğrencinin birincil koçunu değiştir (geçmiş korunur).
 */
export async function changeCoach(data: CoachChangeData): Promise<ApiResponse<CoachChangeResult>> {
  return apiPost<CoachChangeResult>('/api/coaching/assignments/change-coach/', data);
}

export type StudentCoachHistoryResponse = ApiResponse<Assignment[]> & {
  active_coach?: Assignment | null;
  count?: number;
};

/**
 * Öğrencinin koç atama geçmişi.
 */
export async function fetchStudentCoachHistory(studentId: number): Promise<StudentCoachHistoryResponse> {
  const response = await apiGet<Assignment[]>(
    `/api/coaching/assignments/student-history/?student_id=${studentId}`
  );
  const extra = response as StudentCoachHistoryResponse;
  return {
    ...response,
    data: normalizeAssignmentList(response.data),
    active_coach: extra.active_coach ?? null,
    count: extra.count,
  };
}

/**
 * Koça atanabilecek öğrencileri getir
 */
export async function fetchAvailableStudents(coachId: number, params?: {
  search?: string;
  sinif_id?: number;
  seviye?: string;
}): Promise<ApiResponse<AvailableStudent[]>> {
  const searchParams = new URLSearchParams();
  
  if (params?.search) searchParams.append('search', params.search);
  if (params?.sinif_id) searchParams.append('sinif_id', String(params.sinif_id));
  if (params?.seviye) searchParams.append('seviye', params.seviye);
  
  const queryString = searchParams.toString();
  const url = `/api/coaching/coaches/${coachId}/available-students/${queryString ? `?${queryString}` : ''}`;
  
  const response = await apiGet<AvailableStudent[] | { data?: AvailableStudent[] }>(url);
  if (response.success && response.data !== undefined) {
    return { ...response, data: normalizeStudentList(response.data) };
  }
  return { ...response, data: [] };
}

// ==========================================
// INTELLIGENCE API
// ==========================================

export interface IntelligenceDashboard {
  overview: {
    total_coaches: number;
    total_students: number;
    active_assignments: number;
    avg_engagement_score: number;
  };
  risk: {
    high_risk: number;
    medium_risk: number;
    low_risk: number;
    distribution: {
      labels: string[];
      values: number[];
      colors: string[];
    };
  };
  events: {
    pending_count: number;
    weekly_meetings: number;
    completion_rate: number;
  };
  engagement: {
    average_score: number;
    coaches_below_50: number;
  };
}

export interface CoachMetrics {
  coach: {
    id: number;
    ad: string;
    soyad: string;
    aktif: boolean;
  };
  metrics: {
    total_students: number;
    active_students: number;
    capacity_used: number;
    pending_events: number;
    completed_events: number;
    risk_students: number;
  };
  engagement: {
    score: number;
    level: 'excellent' | 'good' | 'moderate' | 'low';
    weekly_meetings: number;
    completion_rate: number;
    avg_response_days: number;
  };
  risk_students: Array<{
    assignment_id: number;
    student_id: number;
    student_name: string;
    risk_score: number;
    risk_level: string;
    reasons: string[];
  }>;
  charts: {
    event_distribution: {
      labels: string[];
      values: number[];
    };
    weekly_trend: {
      labels: string[];
      values: number[];
    };
  };
}

export interface StudentTimeline {
  student: {
    id: number;
    ad: string;
    soyad: string;
  };
  assignment: {
    id: number;
    coach_id: number;
    coach_name: string;
    baslangic_tarihi: string | null;
    durum: string;
  } | null;
  risk: {
    score: number;
    level: string;
    reasons: string[];
  } | null;
  timeline: Array<{
    id: number;
    event_type: string;
    event_type_display: string;
    baslik: string;
    aciklama: string;
    durum: string;
    durum_display: string;
    planned_date: string | null;
    completed_date: string | null;
    created_at: string;
    is_auto: boolean;
    event_source: string;
  }>;
}

export interface RiskStudent {
  assignment_id: number;
  student_id: number;
  student_name: string;
  risk_score: number;
  risk_level: string;
  reasons: string[];
}

/**
 * Intelligence Dashboard verilerini getir
 */
export async function fetchIntelligenceDashboard(): Promise<ApiResponse<IntelligenceDashboard>> {
  return apiGet('/api/coaching/intelligence/dashboard/');
}

/**
 * Koç metriklerini getir
 */
export async function fetchCoachMetrics(coachId: number): Promise<ApiResponse<CoachMetrics>> {
  return apiGet(`/api/coaching/intelligence/coach/${coachId}/metrics/`);
}

/**
 * Öğrenci timeline getir
 */
export async function fetchStudentTimeline(studentId: number): Promise<ApiResponse<StudentTimeline>> {
  return apiGet(`/api/coaching/intelligence/student/${studentId}/timeline/`);
}

/**
 * Yüksek riskli öğrenci listesi
 */
export async function fetchRiskList(params?: {
  coach_id?: number;
  limit?: number;
}): Promise<ApiResponse<{ total_count: number; students: RiskStudent[] }>> {
  const searchParams = new URLSearchParams();
  
  if (params?.coach_id) searchParams.append('coach_id', String(params.coach_id));
  if (params?.limit) searchParams.append('limit', String(params.limit));
  
  const queryString = searchParams.toString();
  const url = `/api/coaching/intelligence/risk-list/${queryString ? `?${queryString}` : ''}`;
  
  return apiGet(url);
}

/** Koç Risk Bildir + otomatik RISK olayları (admin / müdür) */
export interface CoachRiskReport {
  id: number;
  student_id: number;
  student_name: string;
  student_sube_id?: number | null;
  coach_id?: number | null;
  coach_name?: string;
  title: string;
  description?: string;
  reason?: string;
  notes?: string;
  event_source?: string;
  status: string;
  event_date?: string | null;
  created_at?: string | null;
  meeting_draft_id?: number | null;
  attendance?: AttendanceRiskMeta | null;
}

export interface AttendanceRiskMeta {
  severity?: 'attention' | 'alarm' | string;
  reasons?: string[];
  absent_days?: number;
  late_days?: number;
  exit_days?: number;
  consecutive_absent?: number;
  last_3_days?: Array<{
    date: string;
    attended: boolean;
    absent: boolean;
    late: boolean;
    exit: boolean;
  }>;
  last_3_absent?: number;
  threshold_label?: string;
  recommended_action?: string;
}

export interface AttendanceThresholds {
  absence_attention: number;
  absence_alarm: number;
  late_attention: number;
  late_alarm: number;
  consecutive_absent_alarm: number;
  recommended_action_attention: string;
  recommended_action_alarm: string;
  updated_at?: string | null;
  can_edit?: boolean;
}

export interface AttendanceFollowupStudent {
  student_id: number;
  student_name: string;
  sinif_id?: number | null;
  sinif_name?: string;
  library_id?: string | null;
  library_name?: string;
  library_seat?: string;
  coach_id?: number | null;
  coach_name?: string;
  today_status: string;
  today_absent: boolean;
  today_late: boolean;
  today_exit: boolean;
  absent_days: number;
  unexcused_absent_days?: number;
  excused_days?: number;
  late_days: number;
  exit_days: number;
  consecutive_absent: number;
  last_absent_date?: string;
  absent_sources?: string[];
  frequency?: 'normal' | 'tek_seferlik' | 'tekrarlayan' | 'art_arda' | string;
  followup_status?: 'normal' | 'takip' | 'incelenecek' | string;
  last_3_days: Array<{
    date: string;
    attended: boolean;
    absent: boolean;
    late: boolean;
    exit: boolean;
  }>;
  last_3_absent: number;
  severity: 'none' | 'attention' | 'alarm' | string;
  reasons: string[];
  threshold_label: string;
  recommended_action: string;
  partial_absent_days?: number;
  last_late_time?: string;
  recent_days?: Array<{ date: string; state: AttendanceDayState }>;
  today_partial?: boolean;
  today_excused?: boolean;
  today_periods?: AttendancePeriodRow[];
}

export type AttendanceDayState = 'absent' | 'partial' | 'late' | 'exit' | 'present' | 'excused' | 'none';

export interface AttendancePeriodRow {
  source: 'class' | 'library' | string;
  period: 'morning' | 'afternoon' | 'evening' | '';
  period_label: string;
  place: string;
  status: 'present' | 'late' | 'absent' | 'excused' | 'not_at_desk' | string;
  entry_time: string;
  exit_time: string;
}

export interface AttendanceFollowupPayload {
  date: string;
  start_date?: string;
  end_date?: string;
  thresholds: AttendanceThresholds;
  day_counts: {
    total_students: number;
    present: number;
    late: number;
    absent: number;
    exit: number;
    excused: number;
    partial?: number;
  };
  range_counts?: {
    total_students: number;
    absent_students: number;
    late_students: number;
    exit_students: number;
    excused_students: number;
    partial_students?: number;
    repeated_absent: number;
    consecutive_absent: number;
    attention: number;
    alarm: number;
    followup_pending: number;
    total_absent_days: number;
    total_late_days: number;
    total_exit_days: number;
    total_partial_days?: number;
    total_excused_days?: number;
  };
  last_school_date?: string;
  students: AttendanceFollowupStudent[];
  filters?: {
    coaches: Array<{ id: number; name: string }>;
    classes: Array<{ id: number; name: string }>;
    libraries?: Array<{ id: string; name: string }>;
  };
}

export interface AttendanceDayMark {
  source: 'class' | 'library' | string;
  period?: 'morning' | 'afternoon' | 'evening' | '';
  period_label?: string;
  status: 'absent' | 'late' | 'exit' | string;
  exit?: boolean;
  exit_time?: string;
}

export interface AttendanceDayFlag {
  date: string;
  attended: boolean;
  absent: boolean;
  late: boolean;
  exit: boolean;
  excused?: boolean;
  partial?: boolean;
  state?: AttendanceDayState;
  marks?: AttendanceDayMark[];
  periods?: AttendancePeriodRow[];
}

export interface AttendanceStudentHistory {
  date: string;
  start_date?: string;
  end_date?: string;
  student_id: number;
  student_name: string;
  sinif_name?: string;
  library_name?: string;
  library_seat?: string;
  coach_name?: string;
  absent_days: number;
  late_days: number;
  exit_days: number;
  excused_days?: number;
  consecutive_absent: number;
  severity: string;
  threshold_label: string;
  recommended_action: string;
  frequency?: string;
  followup_status?: string;
  last_absent_date?: string;
  absent_sources?: string[];
  last_3_days: AttendanceDayFlag[];
  last_3_absent: number;
  partial_absent_days?: number;
  last_late_time?: string;
  days: AttendanceDayFlag[];
}

export interface AttendanceAnalysisGroup {
  name: string;
  students: number;
  absent_days: number;
  late_days: number;
  alarm: number;
  attention: number;
  today_absent: number;
}

export interface AttendanceAnalysisStudent {
  student_id: number;
  student_name: string;
  sinif_name?: string;
  coach_name?: string;
  absent_days: number;
  late_days: number;
  consecutive_absent: number;
  severity: string;
  threshold_label?: string;
  recent_absent?: number;
  previous_absent?: number;
}

export interface AttendanceAnalysisPayload {
  date: string;
  start_date?: string;
  end_date?: string;
  thresholds: AttendanceThresholds;
  kpis: {
    total_students: number;
    alarm: number;
    attention: number;
    consecutive_alarm: number;
    today_absent: number;
    today_late: number;
    total_absent_days: number;
  };
  by_class: AttendanceAnalysisGroup[];
  by_coach: AttendanceAnalysisGroup[];
  by_library?: AttendanceAnalysisGroup[];
  consecutive: AttendanceAnalysisStudent[];
  rising: AttendanceAnalysisStudent[];
  top_absent: AttendanceAnalysisStudent[];
}

export async function fetchCoachRiskReports(params?: {
  status?: string;
  source?: string;
  limit?: number;
}): Promise<ApiResponse<CoachRiskReport[]> & { kpi?: { pending: number; shown: number } }> {
  const searchParams = new URLSearchParams();
  if (params?.status) searchParams.set('status', params.status);
  if (params?.source) searchParams.set('source', params.source);
  if (params?.limit) searchParams.set('limit', String(params.limit));
  const qs = searchParams.toString();
  return apiGet(`/api/coaching/risk-reports/${qs ? `?${qs}` : ''}`);
}

export async function patchCoachRiskReport(
  eventId: number,
  status: string,
): Promise<ApiResponse<CoachRiskReport>> {
  return apiFetch(`/api/coaching/risk-reports/${eventId}/`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export interface AttendanceRangeParams {
  date?: string;
  start_date?: string;
  end_date?: string;
  range?: 'today' | 'week' | 'month' | 'term' | 'all' | 'custom' | string;
}

function attendanceRangeQuery(params?: string | AttendanceRangeParams): string {
  if (!params) return '';
  if (typeof params === 'string') {
    return `?date=${encodeURIComponent(params)}`;
  }
  const sp = new URLSearchParams();
  if (params.date) sp.set('date', params.date);
  if (params.start_date) sp.set('start_date', params.start_date);
  if (params.end_date) sp.set('end_date', params.end_date);
  if (params.range) sp.set('range', params.range);
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export async function fetchAttendanceFollowup(params?: string | AttendanceRangeParams): Promise<ApiResponse<AttendanceFollowupPayload>> {
  return apiGet(`/api/coaching/attendance-followup/${attendanceRangeQuery(params)}`);
}

export async function fetchAttendanceFollowupAnalysis(params?: string | AttendanceRangeParams): Promise<ApiResponse<AttendanceAnalysisPayload>> {
  const searchParams = new URLSearchParams({ view: 'analysis' });
  if (typeof params === 'string') {
    if (params) searchParams.set('date', params);
  } else if (params) {
    if (params.date) searchParams.set('date', params.date);
    if (params.start_date) searchParams.set('start_date', params.start_date);
    if (params.end_date) searchParams.set('end_date', params.end_date);
    if (params.range) searchParams.set('range', params.range);
  }
  return apiGet(`/api/coaching/attendance-followup/?${searchParams}`);
}

export type AttendanceAnalyticsSource = 'all' | 'class' | 'library';
export type AttendanceAnalyticsPreset = 'today' | '7d' | '30d' | 'term' | 'all' | 'custom';

export interface AttendanceAnalyticsCounter {
  present: number;
  late: number;
  absent: number;
  excused: number;
  not_at_desk: number;
  total: number;
  rate: number | null;
}

export interface AttendanceAnalyticsDailyPoint extends AttendanceAnalyticsCounter {
  date: string;
  label: string;
  weekday: string;
}

export interface AttendanceAnalyticsBreakdownRow {
  id: number | string | null;
  name: string;
  students: number;
  absent_days: number;
  late_days: number;
  alarm: number;
  attention: number;
  total_records: number;
  present_records: number;
  absent_records: number;
  late_records: number;
  rate: number | null;
}

export interface AttendanceAnalyticsHeatmapCell {
  weekday: number;
  weekday_label: string;
  period: 'morning' | 'afternoon' | 'evening';
  period_label: string;
  total: number;
  absent: number;
  late: number;
  excused: number;
  not_at_desk: number;
  absent_rate: number;
}

export interface AttendanceAnalyticsStudent {
  student_id: number;
  student_name: string;
  photo_url: string | null;
  sinif_id: number | null;
  sinif_name: string;
  library_id: string;
  library_name: string;
  library_seat: string;
  coach_id: number | null;
  coach_name: string;
  school_days: number;
  absent_days: number;
  late_days: number;
  exit_days: number;
  excused_days: number;
  partial_days: number;
  not_at_desk_count: number;
  consecutive_absent: number;
  recent_7d_absent: number;
  prev_7d_absent: number;
  trend_delta: number;
  attendance_rate: number | null;
  class_rate: number | null;
  library_rate: number | null;
  class_only_gap_days?: number;
  severity: 'alarm' | 'attention' | 'none';
  reasons: string[];
  threshold_label: string;
  last_absent_date: string;
  last_late_time: string;
  absent_sources: string[];
  last_14_days: Array<{ date: string; label: string; state: string }>;
  last_notification: {
    status: string;
    status_label: string;
    sent_at: string | null;
  } | null;
  needs_followup: boolean;
}

export interface AttendanceAnalyticsPayload {
  start_date: string;
  end_date: string;
  prev_start_date: string;
  prev_end_date: string;
  span_days: number;
  source: AttendanceAnalyticsSource;
  active_term?: {
    id: number;
    name: string;
    code: string;
    start_date: string;
    end_date: string;
  } | null;
  thresholds: {
    absence_attention: number;
    absence_alarm: number;
    late_attention: number;
    late_alarm: number;
    consecutive_absent_alarm: number;
    recommended_action_attention: string;
    recommended_action_alarm: string;
    updated_at: string | null;
  };
  filter_options: {
    classes: Array<{ id: number; name: string }>;
    libraries: Array<{ id: string; name: string }>;
    coaches: Array<{ id: number; name: string }>;
  };
  kpis: {
    total_students: number;
    tracked_students: number;
    attendance_rate: number | null;
    prev_attendance_rate: number | null;
    attendance_rate_delta: number | null;
    total_absent_days: number;
    prev_absent_days: number;
    absent_days_delta: number;
    alarm_count: number;
    attention_count: number;
    consecutive_alarm_count: number;
    late_days: number;
    exit_days: number;
    excused_days: number;
    not_at_desk_count: number;
    followup_pending_count: number;
  };
  status_totals: AttendanceAnalyticsCounter;
  source_compare: {
    class: AttendanceAnalyticsCounter;
    library: AttendanceAnalyticsCounter;
  };
  daily_series: AttendanceAnalyticsDailyPoint[];
  breakdown: {
    by_class: AttendanceAnalyticsBreakdownRow[];
    by_library: AttendanceAnalyticsBreakdownRow[];
    by_coach: AttendanceAnalyticsBreakdownRow[];
  };
  heatmap: AttendanceAnalyticsHeatmapCell[];
  students: AttendanceAnalyticsStudent[];
}

export async function fetchAttendanceAnalytics(params: {
  range?: AttendanceAnalyticsPreset;
  start_date?: string;
  end_date?: string;
  date?: string;
  source?: AttendanceAnalyticsSource;
  class_id?: number | string;
  library_id?: string;
  coach_id?: number | string;
}): Promise<ApiResponse<AttendanceAnalyticsPayload>> {
  const sp = new URLSearchParams();
  if (params.range) sp.set('range', params.range);
  if (params.date) sp.set('date', params.date);
  if (params.start_date) sp.set('start_date', params.start_date);
  if (params.end_date) sp.set('end_date', params.end_date);
  if (params.source && params.source !== 'all') sp.set('source', params.source);
  if (params.class_id) sp.set('class_id', String(params.class_id));
  if (params.library_id) sp.set('library_id', params.library_id);
  if (params.coach_id) sp.set('coach_id', String(params.coach_id));
  return apiGet(`/api/coaching/attendance-followup/analytics/?${sp}`);
}

export async function fetchAttendanceStudentHistory(
  studentId: number,
  params?: string | AttendanceRangeParams,
): Promise<ApiResponse<AttendanceStudentHistory>> {
  const searchParams = new URLSearchParams({ student_id: String(studentId) });
  if (typeof params === 'string') {
    if (params) searchParams.set('date', params);
  } else if (params) {
    if (params.date) searchParams.set('date', params.date);
    if (params.start_date) searchParams.set('start_date', params.start_date);
    if (params.end_date) searchParams.set('end_date', params.end_date);
    if (params.range) searchParams.set('range', params.range);
  }
  return apiGet(`/api/coaching/attendance-followup/?${searchParams}`);
}

export interface StudentParent {
  id: number;
  tam_ad: string;
  veli_turu_display?: string;
  telefon?: string;
  varsayilan?: boolean;
}

export async function fetchStudentParents(studentId: number): Promise<ApiResponse<{ veliler: StudentParent[] }>> {
  return apiGet(`/ogrenciler/api/${studentId}/veliler/`);
}

export interface AttendanceNotifyRecipient {
  recipient_type: 'veli' | 'ogrenci';
  ogrenci_id: number;
  veli_id: number | null;
  display_name: string;
  telefon: string;
  body: string;
  skip_reason: string;
}

export interface AttendanceNotifyPreview {
  student_id: number;
  student_name: string;
  start_date: string;
  end_date: string;
  baslangic_tarihi: string;
  bitis_tarihi: string;
  gelmedigi_gun_sayisi: number;
  gec_geldigi_gun_sayisi: number;
  recipients: AttendanceNotifyRecipient[];
}

export async function previewAttendanceCalendarNotify(
  studentId: number,
  params: AttendanceRangeParams,
): Promise<ApiResponse<AttendanceNotifyPreview>> {
  const search = new URLSearchParams();
  if (params.start_date) search.set('start_date', params.start_date);
  if (params.end_date) search.set('end_date', params.end_date);
  return apiGet(`/api/coaching/attendance-followup/students/${studentId}/notify-preview/?${search}`);
}

export async function sendAttendanceCalendarNotify(
  studentId: number,
  payload: {
    start_date: string;
    end_date: string;
    veli_ids: number[];
    include_student: boolean;
  },
): Promise<ApiResponse<{
  sent: number;
  skipped: number;
  errors: string[];
  sent_details?: Array<{ recipient_type: string; display_name: string; telefon: string; message_status: string }>;
}>> {
  return apiPost(`/api/coaching/attendance-followup/students/${studentId}/notify-send/`, payload);
}

export interface ParentReportRow {
  student_id: number;
  student: string;
  absent: number;
  late: number;
  recipients: number;
  blocked: string;
}

export interface ParentReportResult {
  start_date: string;
  end_date: string;
  out_of_scope: number;
  already_sent: number;
  students?: ParentReportRow[];
  queued?: number;
  skipped?: number;
  failed?: number;
}

/** Aralıkta devamsızlığı olan öğrencilerin takvim PDF'i velilere; dry_run önizler, gönderim 10'ar öğrenci. */
export async function sendAttendanceParentReport(payload: {
  start_date: string;
  end_date: string;
  student_ids: number[];
  include_student: boolean;
  dry_run: boolean;
}): Promise<ApiResponse<ParentReportResult>> {
  return apiPost('/api/coaching/attendance-followup/parent-report/', payload);
}

export async function downloadAttendanceCalendarPdf(
  studentId: number,
  params: AttendanceRangeParams,
  fallbackName: string,
): Promise<void> {
  const search = new URLSearchParams({ export: 'pdf' });
  if (params.date) search.set('date', params.end_date || params.date);
  if (params.start_date) search.set('start_date', params.start_date);
  if (params.end_date) search.set('end_date', params.end_date);
  const res = await fetch(
    resolveApiUrl(`/api/coaching/attendance-followup/students/${studentId}/?${search}`),
    { credentials: 'include', headers: getContextHeaders() },
  );
  if (!res.ok) {
    let message = 'PDF indirilemedi.';
    try {
      const data = await res.json();
      if (data?.error) message = String(data.error);
    } catch {
      /* yanıt dosya değil */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const star = /filename\*=UTF-8''([^;]+)/i.exec(cd);
  const plain = /filename="([^"]+)"/.exec(cd);
  const filename = star?.[1] ? decodeURIComponent(star[1]) : (plain?.[1] || fallbackName);
  await downloadPdfBlob(blob, filename);
}

export async function fetchAttendanceThresholds(): Promise<ApiResponse<AttendanceThresholds>> {
  return apiGet('/api/coaching/attendance-thresholds/');
}

export async function saveAttendanceThresholds(
  data: Partial<AttendanceThresholds>,
): Promise<ApiResponse<AttendanceThresholds>> {
  return apiFetch('/api/coaching/attendance-thresholds/', {
    method: 'PUT',
    body: JSON.stringify(data),
  });
}


// =====================
// PREDICTIVE API
// =====================

export interface PredictiveDashboard {
  overview: {
    total_students: number;
    avg_dropout_score: number;
    avg_success_score: number;
    avg_engagement: number;
    critical_count: number;
    intervention_required: number;
  };
  coaches: {
    total_coaches: number;
    total_assignments: number;
  };
  risk_distribution: {
    labels: string[];
    values: number[];
    colors: string[];
  };
  success_distribution: {
    labels: string[];
    values: number[];
    colors: string[];
  };
  daily_trend: Array<{
    date: string;
    avg_dropout: number;
    count: number;
  }>;
  top_risk_students: Array<{
    student_id: number;
    student_name: string;
    dropout_score: number;
    dropout_level: string;
    intervention_required: boolean;
  }>;
}

export interface StudentScores {
  student: {
    id: number;
    ad: string;
    soyad: string;
  };
  assignment: {
    id: number;
    coach_id: number;
    coach_name: string;
    start_date: string | null;
  } | null;
  scores: {
    dropout_score: number;
    dropout_level: string;
    success_score: number;
    engagement_score: number;
    intervention_required: boolean;
    last_updated: string;
  } | null;
  latest_snapshot: {
    date: string;
    features: Record<string, any>;
    scores: Record<string, any>;
  } | null;
  trend: Array<{
    date: string;
    dropout_score: number;
    success_score: number;
  }>;
}

export interface WeeklyPlan {
  student_id: number;
  meetings_suggested: number;
  homework_volume: string;
  focus_areas: string[];
  intervention_required: boolean;
  priority_level: string;
  recommendations: string[];
}

export interface CoachMatch {
  coach_id: number;
  coach_name: string;
  match_score: number;
  factors: Record<string, number>;
  capacity_available: number;
  current_load: number;
  capacity_total: number;
  load_percentage: number;
}

export interface HighRiskStudent {
  student_id: number;
  student_name: string;
  dropout_score: number;
  dropout_level: string;
  success_score: number;
  engagement_score: number;
  intervention_required: boolean;
  weekly_plan: WeeklyPlan;
}

/**
 * Predictive Dashboard verilerini getir
 */
export async function fetchPredictiveDashboard(): Promise<ApiResponse<PredictiveDashboard>> {
  return apiGet('/api/coaching/predictive/dashboard/');
}

/**
 * Öğrenci skorlarını getir
 */
export async function fetchStudentScores(studentId: number): Promise<ApiResponse<StudentScores>> {
  return apiGet(`/api/coaching/predictive/student/${studentId}/scores/`);
}

/**
 * Öğrenci haftalık plan önerisini getir
 */
export async function fetchStudentWeeklyPlan(studentId: number): Promise<ApiResponse<{ student: any; weekly_plan: WeeklyPlan }>> {
  return apiGet(`/api/coaching/predictive/student/${studentId}/weekly-plan/`);
}

/**
 * Koç eşleştirme önerilerini getir
 */
export async function fetchCoachMatches(studentId: number, limit?: number): Promise<ApiResponse<{ student: any; matches: CoachMatch[] }>> {
  const params = limit ? `?limit=${limit}` : '';
  return apiGet(`/api/coaching/predictive/coach-match/${studentId}/${params}`);
}

/**
 * Yüksek dropout riskli öğrencileri getir
 */
export async function fetchHighRiskStudents(params?: {
  level?: string;
  coach_id?: number;
  limit?: number;
}): Promise<ApiResponse<{ total_count: number; students: HighRiskStudent[] }>> {
  const searchParams = new URLSearchParams();
  
  if (params?.level) searchParams.append('level', params.level);
  if (params?.coach_id) searchParams.append('coach_id', String(params.coach_id));
  if (params?.limit) searchParams.append('limit', String(params.limit));
  
  const queryString = searchParams.toString();
  const url = `/api/coaching/predictive/high-risk/${queryString ? `?${queryString}` : ''}`;
  
  return apiGet(url);
}

/**
 * Predictive döngüsünü manuel çalıştır
 */
export async function runPredictiveCycle(options?: {
  skip_snapshot?: boolean;
  skip_events?: boolean;
}): Promise<ApiResponse<{ output: string }>> {
  return apiPost('/api/coaching/predictive/run-cycle/', options || {});
}

export interface HaftalikProgramItem {
  kind: 'odev' | 'gorusme';
  kind_label: string;
  time: string | null;
  student_id?: number | null;
  assignment_id?: number | null;
  assignment_count?: number;
  meeting_id?: number | null;
  student: string;
  title: string;
  detail: string;
  status: string;
  status_label: string;
  control_state?: 'done' | 'postponed' | 'overdue' | 'pending';
  is_postponed?: boolean;
  postpone_count?: number;
}

export interface HaftalikProgramDay {
  date: string;
  name: string;
  short_name: string;
  day: number;
  items: HaftalikProgramItem[];
}

export interface HaftalikProgram {
  can_pick_coach: boolean;
  coaches: { id: number; name: string }[];
  coach_id: number | null;
  coach_name: string;
  week_start: string;
  week_end: string;
  week_label: string;
  days: HaftalikProgramDay[];
  counts: { odev: number; gorusme: number };
}

export async function fetchHaftalikProgram(params?: {
  week?: string;
  coachId?: number | null;
}): Promise<ApiResponse<HaftalikProgram>> {
  const search = new URLSearchParams();
  if (params?.week) search.set('week', params.week);
  if (params?.coachId) search.set('coach_id', String(params.coachId));
  const query = search.toString();
  return apiGet(`/api/coaching/haftalik-program/${query ? `?${query}` : ''}`);
}

export async function downloadHaftalikProgramPdf(params: {
  week: string;
  coachId?: number | null;
  date?: string | null;
}): Promise<void> {
  const search = new URLSearchParams({ week: params.week });
  if (params.coachId) search.set('coach_id', String(params.coachId));
  if (params.date) search.set('date', params.date);
  const res = await fetch(
    resolveApiUrl(`/api/coaching/haftalik-program/pdf/?${search}`),
    { credentials: 'include', headers: getContextHeaders() },
  );
  if (!res.ok) {
    let message = 'PDF indirilemedi.';
    try {
      const data = await res.json();
      if (data?.error) message = String(data.error);
    } catch {
      /* yanıt dosya değil */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const cd = res.headers.get('Content-Disposition') || '';
  const plain = /filename="([^"]+)"/.exec(cd);
  await downloadPdfBlob(blob, plain?.[1] || 'haftalik-program.pdf');
}

