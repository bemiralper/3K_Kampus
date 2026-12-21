// ─────────────────────────────────────────────────────────────────────────────
//  Ölçme & Değerlendirme — API Client
//  frontend/components/olcme/api.ts
// ─────────────────────────────────────────────────────────────────────────────

import { ensureCsrfCookie, getContextHeaders, getCsrfToken } from '@/lib/api';
import { downloadPdfBlob } from '@/lib/download-file';
import type {
  ExamDetail,
  ExamListItem,
  ExamListPageResponse,
  ExamListSummary,
  ExamCreateForm,
  ExamParticipantRow,
  ParticipantSearchHit,
  ExamRoomItem,
  DenemeSalon,
  ExamSessionItem,
  PreviewStudent,
  SeatingMode,
  LookupItem,
  SessionCreateForm,
  AnswerKey,
  BulkAnswerKeyPayload,
  SubjectItem,
  AnswerKeyItem,
  DATUploadResponse,
  DualDatUpload,
  DualDatPart,
  DualDatSettings,
  DualDatPreview,
  DATParsePayload,
  DATParseResponse,
  DATSessionItem,
  SessionAuditReport,
  StudentOpticalSheet,
  StudentAnswerItem,
  MappingTemplate,
  StudentSearchResult,
  MatchSuggestionsResponse,
  AnalysisSummary,
  AnalysisSectionItem,
  StudentAnalysis,
  ClassAnalysis,
  RankingItem,
  QuestionAnalysis,
  StrategyItem,
  ComparisonItem,
  StudentDetailResponse,
  StudentExamResponse,
  DevelopmentResponse,
  TopicItem,
  OutcomeItem,
  SubOutcomeItem,
  MatchResult,
  PuanAyarlari,
  PuanYilSeti,
  KatsayiKind,
  OptikFormDetay,
  OptikFormOzet,
  ExamPublishStatus,
  ExamPublishPreview,
  ExamPublishDispatch,
  ExamRecipientOptions,
} from './types';

const BASE = '/api/coaching/olcme-degerlendirme/exams';

/**
 * DRF validasyon hatalarını okunabilir string'e çevirir.
 * { "items": { "non_field_errors": ["Soru numaraları tekrarsız olmalıdır."] } }
 * → "items: Soru numaraları tekrarsız olmalıdır."
 */
function extractValidationErrors(err: Record<string, unknown>): string | null {
  if (!err || typeof err !== 'object') return null;
  const parts: string[] = [];
  for (const [key, val] of Object.entries(err)) {
    if (Array.isArray(val)) {
      parts.push(val.join(', '));
    } else if (typeof val === 'object' && val !== null) {
      // nested: { non_field_errors: [...] }
      const inner = extractValidationErrors(val as Record<string, unknown>);
      if (inner) parts.push(inner);
    } else if (typeof val === 'string') {
      parts.push(val);
    }
  }
  return parts.length > 0 ? parts.join('; ') : null;
}

export async function getMutatingHeaders(signal?: AbortSignal | null): Promise<Record<string, string>> {
  try {
    await ensureCsrfCookie(signal || undefined);
  } catch {
    /* Asıl istek sunucu hatasını döndürür */
  }
  const csrfToken = getCsrfToken();
  return {
    ...getContextHeaders(),
    ...(csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
  };
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const isMutating = method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
  const isFormData = typeof FormData !== 'undefined' && options.body instanceof FormData;
  const baseHeaders = isMutating
    ? await getMutatingHeaders(options.signal)
    : getContextHeaders();
  const res = await fetch(url, {
    credentials: 'include',
    ...options,
    headers: {
      ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
      ...baseHeaders,
      ...options.headers,
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    // DRF validasyon hataları { field: [...messages] } yapısında gelebilir
    const msg = err?.error || err?.detail || extractValidationErrors(err) || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

// ── Sınav CRUD ───────────────────────────────────────────────────────────────

/* Boş string tarih/datetime/sayısal alanları null'a çevir (Django DateField/DateTimeField/IntegerField boş string kabul etmez) */
function cleanPayload(data: Record<string, unknown>): Record<string, unknown> {
  const nullIfEmpty = ['exam_date', 'result_publish_date', 'answer_key_publish_date', 'duration_minutes', 'puan_yili'];
  const cleaned = { ...data };
  for (const key of nullIfEmpty) {
    if (key in cleaned && cleaned[key] === '') {
      cleaned[key] = null;
    }
  }
  return cleaned;
}

export const examApi = {
  list: (params?: Record<string, string>, signal?: AbortSignal) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<ExamListItem[]>(`${BASE}/${qs}`, signal ? { signal } : undefined);
  },

  listPaginated: (params: Record<string, string>, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ ...params, paginate: '1' }).toString();
    return request<ExamListPageResponse>(`${BASE}/?${qs}`, signal ? { signal } : undefined);
  },

  summary: (params?: Record<string, string>, signal?: AbortSignal) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<ExamListSummary>(`${BASE}/summary/${qs}`, signal ? { signal } : undefined);
  },

  downloadListPdf: async (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    const res = await fetch(`${BASE}/list-pdf/${qs}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string })?.error || 'Liste PDF indirilemedi.');
    }
    const blob = await res.blob();
    await downloadPdfBlob(blob, 'sinav-listesi.pdf');
  },

  detail: (id: number) => request<ExamDetail>(`${BASE}/${id}/`),

  create: (data: ExamCreateForm & Record<string, unknown>) =>
    request<ExamDetail>(`${BASE}/`, {
      method: 'POST',
      body: JSON.stringify(cleanPayload(data as unknown as Record<string, unknown>)),
    }),

  update: (id: number, data: Partial<ExamDetail>) =>
    request<ExamDetail>(`${BASE}/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(cleanPayload(data as unknown as Record<string, unknown>)),
    }),

  delete: (id: number) =>
    request<void>(`${BASE}/${id}/`, { method: 'DELETE' }),

  // ── Bölüm ────────────────────────────────────────────────────────────────

  addSection: (examId: number, data: object) =>
    request<ExamDetail>(`${BASE}/${examId}/add_section/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  removeSection: (examId: number, sectionId: number) =>
    request<ExamDetail>(`${BASE}/${examId}/remove_section/`, {
      method: 'POST',
      body: JSON.stringify({ section_id: sectionId }),
    }),

  updateSection: (examId: number, sectionId: number, data: { name?: string; question_start?: number; question_end?: number; order?: number; subject?: number | null }) =>
    request<ExamDetail>(`${BASE}/${examId}/update_section/`, {
      method: 'POST',
      body: JSON.stringify({ section_id: sectionId, ...data }),
    }),

  reorderSections: (examId: number, sectionIds: number[]) =>
    request<ExamDetail>(`${BASE}/${examId}/reorder_sections/`, {
      method: 'POST',
      body: JSON.stringify({ section_ids: sectionIds }),
    }),

  applyTemplate: (examId: number) =>
    request<{ message: string; data: ExamDetail }>(
      `${BASE}/${examId}/apply_template/`,
      { method: 'POST' },
    ),

  /** Mevcut alanlara eksik dersleri ekler */
  ensureSubSections: (examId: number) =>
    request<{ message: string; data: ExamDetail }>(
      `${BASE}/${examId}/ensure_sub_sections/`,
      { method: 'POST' },
    ),

  /** Müfredat derslerini bölümlere otomatik bağla */
  linkSubjects: (examId: number) =>
    request<{ message: string; data: ExamDetail }>(
      `${BASE}/${examId}/link_subjects/`,
      { method: 'POST' },
    ),

  /** TYT / AYT Felsefe (Seçmeli) bloğunu aç/kapat */
  setOptionalPhilosophy: (examId: number, include: boolean) =>
    request<ExamDetail>(`${BASE}/${examId}/set_optional_philosophy/`, {
      method: 'POST',
      body: JSON.stringify({ include }),
    }),

  /** Sınav durumunu güncelle */
  updateStatus: (examId: number, status: string) =>
    request<ExamDetail>(`${BASE}/${examId}/update_status/`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),

  // ── Oturum ────────────────────────────────────────────────────────────────

  addSession: (examId: number, data: SessionCreateForm) =>
    request<ExamDetail>(`${BASE}/${examId}/add_session/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  removeSession: (examId: number, sessionId: number) =>
    request<ExamDetail>(`${BASE}/${examId}/remove_session/`, {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId }),
    }),

  updateSession: (examId: number, sessionId: number, data: object) =>
    request<ExamDetail>(`${BASE}/${examId}/update_session/`, {
      method: 'POST',
      body: JSON.stringify({ session_id: sessionId, ...data }),
    }),

  // ── Şablon ────────────────────────────────────────────────────────────────

  templates: (includeOptionalPhilosophy = true) =>
    request<Record<string, { label: string; duration: number; sections: { name: string; question_start: number; question_end: number; question_count: number; order: number }[]; sub_sections?: Record<string, { name: string; question_start: number; question_end: number; question_count: number; order: number }[]> }>>(
      `${BASE}/templates/?include_optional_philosophy=${includeOptionalPhilosophy ? 'true' : 'false'}`,
    ),

  // ── Lookup ────────────────────────────────────────────────────────────────

  siniflar: () => request<LookupItem[]>(`${BASE}/siniflar/`),

  sinifSeviyeleri: () => request<LookupItem[]>(`${BASE}/sinif-seviyeleri/`),

  denemeHizmetleri: () => request<LookupItem[]>(`${BASE}/deneme-hizmetleri/`),

  denemePaketleri: (seviyeId?: number) => {
    const qs = seviyeId ? `?seviye_id=${seviyeId}` : '';
    return request<(LookupItem & { deneme_sayisi: number; seviye_ids?: number[] })[]>(
      `${BASE}/deneme-paketleri/${qs}`,
    );
  },

  previewParticipants: (data: {
    sinif_ids?: number[];
    sinif_seviyesi_ids?: number[];
    deneme_paketi_ids?: number[];
  }) =>
    request<{ count: number; students: PreviewStudent[] }>(`${BASE}/preview-participants/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  searchCandidateStudents: (q: string, signal?: AbortSignal) =>
    request<PreviewStudent[]>(`${BASE}/students/search/?q=${encodeURIComponent(q)}`, signal ? { signal } : undefined),

  participants: (examId: number) =>
    request<{
      count: number;
      participants: ExamParticipantRow[];
      rooms: ExamRoomItem[];
      sessions?: ExamSessionItem[];
    }>(
      `${BASE}/${examId}/participants/`,
    ),

  addParticipant: (
    examId: number,
    studentId: number,
    examSessionId?: number | null,
    seat?: { room_id: number; seat_no: number },
  ) =>
    request<ExamParticipantRow>(`${BASE}/${examId}/participants/add/`, {
      method: 'POST',
      body: JSON.stringify({
        student_id: studentId,
        exam_session_id: examSessionId ?? null,
        ...(seat ? { room_id: seat.room_id, seat_no: seat.seat_no } : {}),
      }),
    }),

  patchParticipant: (examId: number, participantId: number, data: Record<string, unknown>) =>
    request<ExamParticipantRow>(`${BASE}/${examId}/participants/${participantId}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  swapSeats: (examId: number, firstId: number, secondId: number, force = false) =>
    request<{ first: ExamParticipantRow; second: ExamParticipantRow }>(
      `${BASE}/${examId}/participants/swap/`,
      {
        method: 'POST',
        body: JSON.stringify({ first_id: firstId, second_id: secondId, force }),
      },
    ),

  removeParticipant: (examId: number, participantId: number) =>
    request<void>(`${BASE}/${examId}/participants/${participantId}/`, { method: 'DELETE' }),

  missingParticipants: (examId: number) =>
    request<{
      count: number;
      students: {
        student_id: number;
        full_name: string;
        okul_no: string;
        sinif: string;
        sinif_seviyesi: string;
        deneme_paketi: string;
        profil_foto?: string | null;
      }[];
    }>(`${BASE}/${examId}/participants/missing/`),

  addMissingParticipants: (examId: number, studentIds: number[], examSessionId?: number | null) =>
    request<{ added: number; errors: string[] }>(`${BASE}/${examId}/participants/missing/`, {
      method: 'POST',
      body: JSON.stringify({
        student_ids: studentIds,
        exam_session_id: examSessionId ?? null,
      }),
    }),

  searchParticipants: (examId: number, q: string, examSessionId?: number | null) =>
    request<ParticipantSearchHit[]>(
      `${BASE}/${examId}/participants/search/?q=${encodeURIComponent(q)}${
        examSessionId ? `&exam_session_id=${examSessionId}` : ''
      }`,
    ),

  rooms: (examId: number) =>
    request<{
      rooms: ExamRoomItem[];
      participant_count: number;
      total_capacity: number;
      warning: string | null;
    }>(`${BASE}/${examId}/rooms/`),

  denemeSalonlari: () =>
    request<DenemeSalon[]>('/api/coaching/olcme-degerlendirme/deneme-salonlari/'),

  saveDenemeSalon: (name: string, capacity: number, inactiveSeats?: number[]) =>
    request<DenemeSalon>('/api/coaching/olcme-degerlendirme/deneme-salonlari/', {
      method: 'POST',
      body: JSON.stringify({
        name,
        capacity,
        ...(inactiveSeats ? { inactive_seats: inactiveSeats } : {}),
      }),
    }),

  updateDenemeSalon: (id: number, name: string, capacity: number, inactiveSeats?: number[]) =>
    request<DenemeSalon>(`/api/coaching/olcme-degerlendirme/deneme-salonlari/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify({
        name,
        capacity,
        ...(inactiveSeats ? { inactive_seats: inactiveSeats } : {}),
      }),
    }),

  deleteDenemeSalon: (id: number) =>
    request<void>(`/api/coaching/olcme-degerlendirme/deneme-salonlari/${id}/`, { method: 'DELETE' }),

  saveRooms: (examId: number, rooms: ExamRoomItem[]) =>
    request<{
      rooms: ExamRoomItem[];
      participant_count: number;
      total_capacity: number;
      warning: string | null;
    }>(`${BASE}/${examId}/rooms/`, {
      method: 'PUT',
      body: JSON.stringify({ rooms }),
    }),

  seating: (
    examId: number,
    mode: SeatingMode,
    onlyUnassigned = false,
    examSessionId?: number | null,
    includeLocked = false,
  ) =>
    request<{ ok: boolean; placed: number; unplaced: number; locked?: number; mode: string; error?: string }>(
      `${BASE}/${examId}/seating/`,
      {
        method: 'POST',
        body: JSON.stringify({
          mode,
          only_unassigned: onlyUnassigned,
          exam_session_id: examSessionId ?? null,
          include_locked: includeLocked,
        }),
      },
    ),

  audience: (examId: number) =>
    request<{
      id: number;
      sinif_seviyesi_id: number | null;
      sinif_seviyesi: string;
      deneme_paketi_id: number | null;
      deneme_paketi: string;
    }[]>(`${BASE}/${examId}/audience/`),

  saveAudience: (examId: number, audience: { sinif_seviyesi_id?: number | null; deneme_paketi_id?: number | null }[]) =>
    request<unknown>(`${BASE}/${examId}/audience/`, {
      method: 'PUT',
      body: JSON.stringify({ audience }),
    }),

  bulkAttendance: (
    examId: number,
    data: { attendance: 'present' | 'absent'; participant_ids?: number[]; session_id?: number | null },
  ) =>
    request<{ ok: boolean; updated: number; attendance: string }>(
      `${BASE}/${examId}/participants/bulk-attendance/`,
      { method: 'POST', body: JSON.stringify(data) },
    ),

  hatirlatmaPreview: (examId: number, participantIds: number[], eventKey = 'sinav.hatirlatma') =>
    request<{
      event_key: string;
      event_label: string;
      preview_body: string;
      preview_body_veli?: string;
      preview_body_ogrenci?: string;
      supports_ogrenci?: boolean;
      binding_hint: string;
      students: {
        participant_id: number;
        student_id: number;
        full_name: string;
        salon_ad: string;
        sira: string;
        recipients: {
          recipient_type: string;
          veli_id: number | null;
          display_name: string;
          telefon: string;
          skip_reason: string;
        }[];
      }[];
    }>(`${BASE}/${examId}/hatirlatma/preview/`, {
      method: 'POST',
      body: JSON.stringify({ participant_ids: participantIds, event_key: eventKey }),
    }),

  hatirlatmaSend: (examId: number, data: {
    participant_ids: number[];
    veli_ids: number[];
    student_ids?: number[];
    include_student?: boolean;
    event_key?: string;
    campaign_id?: string | null;
    targets?: { participant_id: number; kind: 'veli' | 'ogrenci'; person_id: number }[];
  }) =>
    request<{
      sent: number;
      skipped: number;
      errors: string[];
      campaign_id?: string | null;
      results?: {
        participant_id: number;
        student_id: number;
        person_id: number;
        kind: 'veli' | 'ogrenci';
        name: string;
        student_name: string;
        status: 'sent' | 'failed';
        reason: string;
      }[];
    }>(
      `${BASE}/${examId}/hatirlatma/send/`,
      { method: 'POST', body: JSON.stringify(data) },
    ),

  publishDispatch: (examId: number) =>
    request<ExamPublishStatus>(`${BASE}/${examId}/publish-dispatch/`),

  publishPreview: (examId: number, kind: 'karne' | 'answer_key') =>
    request<ExamPublishPreview>(`${BASE}/${examId}/publish-dispatch/preview/?kind=${kind}`),

  publishSendNow: (
    examId: number,
    kind: 'karne' | 'answer_key',
    payload?: {
      include_veli?: boolean;
      include_student?: boolean;
      student_ids?: number[];
      veli_ids?: number[];
      answer_ids?: number[];
      excluded_student_ids?: number[];
      excluded_veli_ids?: number[];
    },
  ) =>
    request<{
      ok: boolean;
      already?: boolean;
      sent?: number;
      skipped?: number;
      errors?: string[];
      error?: string;
      status?: string;
      campaign_id?: string | null;
      dispatch: ExamPublishStatus;
    }>(`${BASE}/${examId}/publish-dispatch/send-now/`, {
      method: 'POST',
      body: JSON.stringify({ kind, ...payload }),
    }),

  publishReschedule: (
    examId: number,
    kind: 'karne' | 'answer_key',
    scheduledAt: string | null,
    isEnabled = false,
    recipientOptions?: ExamRecipientOptions,
  ) =>
    request<ExamPublishStatus>(`${BASE}/${examId}/publish-dispatch/reschedule/`, {
      method: 'POST',
      body: JSON.stringify({ kind, scheduled_at: scheduledAt, is_enabled: isEnabled, recipient_options: recipientOptions }),
    }),

  answerKeyPdfMeta: (examId: number) =>
    request<{ has_uploaded: boolean; can_generate: boolean; filename: string }>(
      `${BASE}/${examId}/answer-key-pdf/`,
    ),

  downloadAnswerKeyPdf: async (
    examId: number,
    opts?: 'uploaded' | 'generated' | {
      source?: 'uploaded' | 'generated';
      copies?: number;
      booklet?: string;
    },
  ) => {
    const options = typeof opts === 'string' ? { source: opts } : (opts || {});
    const qs = new URLSearchParams({ download: '1' });
    if (options.source === 'generated') qs.set('source', 'generated');
    if (options.copies) qs.set('copies', String(options.copies));
    if (options.booklet) qs.set('booklet', options.booklet);
    const res = await fetch(`${BASE}/${examId}/answer-key-pdf/?${qs}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || 'PDF indirilemedi.');
    }
    const blob = await res.blob();
    const name = filenameFromDisposition(
      res.headers.get('content-disposition'),
      'cevap-anahtari.pdf',
    );
    await downloadPdfBlob(blob, name);
  },

  uploadAnswerKeyPdf: async (examId: number, file: File) => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${BASE}/${examId}/answer-key-pdf/`, {
      method: 'POST',
      credentials: 'include',
      headers: await getMutatingHeaders(),
      body: form,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || 'PDF yüklenemedi.');
    }
    return res.json() as Promise<{ ok: boolean; has_uploaded: boolean; filename: string }>;
  },

  deleteAnswerKeyPdf: (examId: number) =>
    request<{ ok: boolean; has_uploaded: boolean }>(`${BASE}/${examId}/answer-key-pdf/`, {
      method: 'DELETE',
    }),

  // ── Yardımcı ──────────────────────────────────────────────────────────────

  lock: (id: number) => request(`${BASE}/${id}/lock/`, { method: 'POST' }),
  unlock: (id: number) => request(`${BASE}/${id}/unlock/`, { method: 'POST' }),

  copy: (id: number, name?: string) =>
    request<ExamDetail>(`${BASE}/${id}/copy/`, {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),

  // ── TYT-AYT Bağlantı ─────────────────────────────────────────────────────

  /** Bağlanabilir TYT sınavlarını listele */
  tytExams: () =>
    request<{ id: number; name: string; exam_date: string | null; status: string; already_linked: boolean }[]>(
      `${BASE}/tyt-exams/`,
    ),

  /** AYT sınavına TYT sınavı bağla */
  linkTyt: (examId: number, tytExamId: number | null) =>
    request<{ message: string; data: ExamDetail }>(`${BASE}/${examId}/link-tyt/`, {
      method: 'POST',
      body: JSON.stringify({ tyt_exam_id: tytExamId }),
    }),
};

// ── Cevap Anahtarı API ──────────────────────────────────────────────────────

export const answerKeyApi = {
  /** Sınava ait tüm cevap anahtarlarını getir */
  list: (examId: number) =>
    request<AnswerKey[]>(`${BASE}/${examId}/answer-keys/`),

  /** Tekil cevap anahtarı detay */
  detail: (examId: number, akId: number) =>
    request<AnswerKey>(`${BASE}/${examId}/answer-keys/${akId}/`),

  /** Cevap anahtarı sil */
  delete: (examId: number, akId: number) =>
    request<void>(`${BASE}/${examId}/answer-keys/${akId}/`, { method: 'DELETE' }),

  /** Toplu cevap anahtarı aktarımı */
  bulkImport: (examId: number, data: BulkAnswerKeyPayload) =>
    request<{ answer_key: AnswerKey; b_answer_key: AnswerKey | null; message: string }>(
      `${BASE}/${examId}/answer-keys/bulk-import/`,
      { method: 'POST', body: JSON.stringify(data) },
    ),

  /** Tekil soru güncelle */
  updateItem: (examId: number, akId: number, data: { item_id: number; correct_answer?: string; outcome_id?: number | null; sub_outcome_id?: number | null; is_cancelled?: boolean; imported_outcome_text?: string }) =>
    request<AnswerKeyItem>(
      `${BASE}/${examId}/answer-keys/${akId}/update-item/`,
      { method: 'PATCH', body: JSON.stringify(data) },
    ),

  /** Kazanım ağacı (sınav türüne göre filtrelenmiş) */
  outcomes: (examId: number) =>
    request<SubjectItem[]>(`${BASE}/${examId}/answer-keys/outcomes/`),

  /** Toplu satır güncelle */
  bulkUpdateItems: (examId: number, akId: number, items: { item_id: number; outcome_id?: number | null; sub_outcome_id?: number | null; imported_outcome_text?: string }[]) =>
    request<{ updated: number }>(
      `${BASE}/${examId}/answer-keys/${akId}/bulk-update-items/`,
      { method: 'PATCH', body: JSON.stringify({ items }) },
    ),

  /** Tüm sınav için sırayla toplu kazanım ata */
  bulkAssignOutcomes: (examId: number, akId: number, texts: string[], createIfMissing = true) =>
    request<{
      matched: number;
      created: number;
      /** Maarif kataloğunda yoktu; birebir YKS (2018) kazanımına bağlandı */
      yks_matched?: number;
      /** Başka derse ait olduğu için yazılmayan satır sayısı */
      foreign_subject: number;
      total: number;
      results: {
        item_id: number;
        question_number: number;
        section_id: number;
        section_name: string;
        input_text: string;
        outcome_id: number | null;
        sub_outcome_id?: number | null;
        outcome_code: string | null;
        outcome_text: string | null;
        topic_name: string | null;
        match_score: number;
        match_type: string | null;
        created: boolean;
        /** Metin başka dersin kazanımı — bu bölüme yazılmadı */
        foreign_subject: boolean;
      }[];
    }>(
      `${BASE}/${examId}/answer-keys/${akId}/bulk-assign-outcomes/`,
      { method: 'POST', body: JSON.stringify({ texts, create_if_missing: createIfMissing }) },
    ),
};

// ── Sonuç Yükleme (DAT Upload) API ─────────────────────────────────────────

export const dualDatApi = {
  upload: (examId: number, verbal: File, numeric: File, reference?: File) => {
    const body = new FormData();
    body.append('verbal', verbal);
    body.append('numeric', numeric);
    if (reference) body.append('booklet_reference', reference);
    return request<DualDatUpload>(`${BASE}/${examId}/results/dual-dat/`, {
      method: 'POST', body, headers: getContextHeaders(),
    });
  },
  open: (examId: number, sessionId: number) =>
    request<DualDatUpload>(`${BASE}/${examId}/results/dual-dat/${sessionId}/`),
  preview: (examId: number, sessionId: number, settings: DualDatSettings) =>
    request<DualDatPreview>(`${BASE}/${examId}/results/dual-dat/${sessionId}/`, {
      method: 'POST', body: JSON.stringify({ settings }),
    }),
  confirm: (examId: number, sessionId: number, settings: DualDatSettings, previewToken: string) =>
    request<{ session: DATSessionItem }>(`${BASE}/${examId}/results/dual-dat/${sessionId}/`, {
      method: 'POST', body: JSON.stringify({ settings, preview_token: previewToken }),
    }),
};

export const uploadApi = {
  /** DAT dosyasını yükle */
  upload: async (examId: number, file: File): Promise<DATUploadResponse> => {
    const formData = new FormData();
    formData.append('dat_file', file);

    const res = await fetch(`${BASE}/${examId}/results/upload/`, {
      method: 'POST',
      credentials: 'include',
      headers: await getMutatingHeaders(),
      body: formData,
      // Content-Type header'ını SET ETMEYİN — browser FormData boundary'yi otomatik ayarlar
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || `HTTP ${res.status}`);
    }
    return res.json();
  },

  /** Yüklenen DAT'ı parse et (field mappings ile) */
  parse: (examId: number, sessionId: number, payload: DATParsePayload) =>
    request<DATParseResponse>(
      `${BASE}/${examId}/results/${sessionId}/parse/`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  /** Yükleme oturumlarını getir */
  listSessions: (examId: number) =>
    request<DATSessionItem[]>(`${BASE}/${examId}/results/sessions/`),

  /** Yükleme oturumu sil */
  deleteSession: (examId: number, sessionId: number) =>
    request<void>(`${BASE}/${examId}/results/sessions/${sessionId}/`, { method: 'DELETE' }),

  /** Öğrenci kitapçık türünü değiştir */
  updateStudentBooklet: (examId: number, answerId: number, booklet: string) =>
    request<StudentAnswerItem>(`${BASE}/${examId}/results/students/${answerId}/booklet/`, {
      method: 'PATCH',
      body: JSON.stringify({ booklet }),
    }),

  /** Oturumun sonuçlarını getir (tekrar DAT yüklemeden) */
  sessionResults: (examId: number, sessionId: number) =>
    request<DATParseResponse>(`${BASE}/${examId}/results/sessions/${sessionId}/results/`),

  /** Oturum sağlık denetimi ve yoklama çapraz kontrolü */
  sessionAudit: (examId: number, sessionId: number) =>
    request<SessionAuditReport>(`${BASE}/${examId}/results/sessions/${sessionId}/audit/`),

  /** Kayıtlı DAT ile oturum cevaplarını yeniden hizala */
  realignSession: (examId: number, sessionId: number) =>
    request<{ success: boolean; updated: number }>(`${BASE}/${examId}/results/sessions/${sessionId}/realign/`, {
      method: 'POST',
    }),

  /** Oturum sonuçlarını CSV olarak indir */
  exportSessionCsv: async (examId: number, sessionId: number, scope: 'all' | 'issues' | 'unmatched' = 'all'): Promise<Blob> => {
    const res = await fetch(`${BASE}/${examId}/results/sessions/${sessionId}/export/?scope=${scope}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) throw new Error(`CSV indirilemedi (HTTP ${res.status})`);
    return res.blob();
  },

  /** Düzeltilmiş sabit genişlikli DAT dosyasını indir */
  exportCorrectedDat: async (
    examId: number,
    sessionId: number,
    encoding: 'windows-1254' | 'utf-8' = 'windows-1254',
  ): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch(`${BASE}/${examId}/results/sessions/${sessionId}/export-dat/?encoding=${encoding}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) throw new Error(`DAT indirilemedi (HTTP ${res.status})`);
    const cd = res.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="?([^";]+)"?/i);
    return { blob: await res.blob(), filename: m?.[1] || `duzeltilmis_sinav_${examId}.dat` };
  },

  /** Sanal optik form (bölüm bazlı cevaplar ve D/Y/B karşılaştırması) */
  studentSheet: (examId: number, answerId: number) =>
    request<StudentOpticalSheet>(`${BASE}/${examId}/results/students/${answerId}/sheet/`),

  /** Satır içi cevap/kitapçık/kimlik düzeltme ve yeniden skorlama */
  updateStudentAnswers: (
    examId: number,
    answerId: number,
    payload: {
      answers?: Record<string, string>;
      booklet?: string;
      raw_student_id?: string;
      raw_student_name?: string;
    },
  ) =>
    request<{ sheet: StudentOpticalSheet; section_nets: Record<string, number> }>(
      `${BASE}/${examId}/results/students/${answerId}/answers/`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),

  /** Optik sonuç satırını siler. Kurumdaki öğrenci kaydı durur. */
  deleteResultRow: (examId: number, answerId: number) =>
    request<void>(`${BASE}/${examId}/results/students/${answerId}/`, { method: 'DELETE' }),

  /** Manuel öğrenci eşleştirme */
  updateStudentMatch: (examId: number, answerId: number, studentId: number | null) =>
    request<{ id: number; matched_student_id: number | null; matched_student_name: string | null; match_score: number; match_method: string }>(
      `${BASE}/${examId}/results/students/${answerId}/match/`,
      { method: 'PATCH', body: JSON.stringify({ student_id: studentId }) },
    ),

  /** Öğrenci arama (eşleştirme dialog'u için) */
  searchStudents: (examId: number, query: string, answerId?: number) => {
    const qs = new URLSearchParams({ q: query });
    if (answerId) qs.set('answer_id', String(answerId));
    return request<StudentSearchResult[]>(`${BASE}/${examId}/results/students/search/?${qs}`);
  },

  /** DAT kaydı için skorlanmış aday önerileri */
  suggestStudents: (examId: number, answerId: number) =>
    request<MatchSuggestionsResponse>(
      `${BASE}/${examId}/results/students/${answerId}/suggestions/`,
    ),

  /** Eşleşmemiş sonuçları güncel öğrenci havuzuyla yeniden eşleştir */
  rematchUnmatched: (examId: number) =>
    request<{
      success: boolean;
      total_unmatched: number;
      newly_matched: number;
      still_unmatched: number;
      matched: Array<{
        answer_id: number;
        raw_student_id: string;
        raw_student_name: string;
        matched_student_id: number;
        matched_student_name: string;
        match_score: number;
        match_method: string;
      }>;
      message?: string;
    }>(`${BASE}/${examId}/results/rematch/`, { method: 'POST' }),

  /** TÜM sınavlardaki eşleşmemiş sonuçları toplu yeniden eşleştir */
  rematchAll: () =>
    request<{
      success: boolean;
      total_unmatched: number;
      newly_matched: number;
      still_unmatched: number;
      exam_results: Array<{
        exam_id: number;
        exam_name: string;
        newly_matched: number;
        still_unmatched: number;
      }>;
      message?: string;
    }>(`${BASE}/rematch-all/`, { method: 'POST' }),
};

// ── Eşleştirme Şablonu API ─────────────────────────────────────────────────

export const mappingTemplateApi = {
  /** Şablonları listele (sınav türüne göre filtreli) */
  list: (examType?: string, sourcePart?: DualDatPart) => {
    const params = new URLSearchParams();
    if (examType) params.set('exam_type', examType);
    if (sourcePart) params.set('source_part', sourcePart);
    return request<MappingTemplate[]>(`${BASE}/mapping-templates/${params.size ? `?${params}` : ''}`);
  },

  /** Yeni şablon oluştur */
  create: (data: {
    name: string;
    exam_type: string;
    source_part?: DualDatPart;
    mappings: { field: string; start: number; end: number; label: string }[];
    first_line_is_header: boolean;
    student_id_field: string;
  }) =>
    request<MappingTemplate>(`${BASE}/mapping-templates/create/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Şablon sil */
  delete: (templateId: number) =>
    request<void>(`${BASE}/mapping-templates/${templateId}/`, { method: 'DELETE' }),
};

// ── Analiz API ──────────────────────────────────────────────────────────────

export const analysisApi = {
  /** Genel sınav özet paneli */
  summary: (examId: number, sessionId?: number, rankingYear?: number) => {
    const params = new URLSearchParams();
    if (sessionId) params.set('session_id', String(sessionId));
    if (rankingYear) params.set('ranking_year', String(rankingYear));
    const qs = params.toString() ? `?${params}` : '';
    return request<AnalysisSummary>(`${BASE}/${examId}/analysis/summary/${qs}`);
  },

  /** Ders bazlı analiz */
  sections: (examId: number, sessionId?: number) => {
    const qs = sessionId ? `?session_id=${sessionId}` : '';
    return request<{ sections: AnalysisSectionItem[] }>(`${BASE}/${examId}/analysis/sections/${qs}`);
  },

  /** Öğrenci bazlı detay */
  students: (examId: number, sessionId?: number, studentId?: number, rankingYear?: number) => {
    const params = new URLSearchParams();
    if (sessionId) params.set('session_id', String(sessionId));
    if (studentId) params.set('student_id', String(studentId));
    if (rankingYear) params.set('ranking_year', String(rankingYear));
    const qs = params.toString() ? `?${params}` : '';
    return request<{ students: StudentAnalysis[]; total_students: number }>(`${BASE}/${examId}/analysis/students/${qs}`);
  },

  /** Öğrenci detay (sınıf/kurum kıyaslama verisi ile) */
  studentDetail: (examId: number, answerId: number, rankingYear?: number, signal?: AbortSignal) => {
    const qs = rankingYear ? `?ranking_year=${rankingYear}` : '';
    return request<StudentDetailResponse>(`${BASE}/${examId}/analysis/students/${answerId}/detail/${qs}`, {signal});
  },

  /** Yeni karne belgesi (PDF ile aynı HTML). Sunucuda kapalıysa enabled=false. */
  karneHtml: (examId: number, answerId: number, rankingYear?: number) => {
    const qs = rankingYear ? `?ranking_year=${rankingYear}` : '';
    return request<{ enabled: boolean; html?: string }>(
      `${BASE}/${examId}/analysis/students/${answerId}/karne-html/${qs}`,
    );
  },

  /** Sınıf/Şube analizi */
  classes: (examId: number, sessionId?: number) => {
    const qs = sessionId ? `?session_id=${sessionId}` : '';
    return request<{ classes: ClassAnalysis[] }>(`${BASE}/${examId}/analysis/classes/${qs}`);
  },

  /** Sıralama ve yüzdelik dilim */
  rankings: (examId: number, sessionId?: number, rankingYear?: number) => {
    const params = new URLSearchParams();
    if (sessionId) params.set('session_id', String(sessionId));
    if (rankingYear) params.set('ranking_year', String(rankingYear));
    const qs = params.toString() ? `?${params}` : '';
    return request<{ rankings: RankingItem[]; sections: import('./types').RankingSectionInfo[]; total_students: number; top_10_count: number; bottom_10_count: number; avg_score: number; referans_yil: number; section_avgs?: Record<string, { avg_correct: number; avg_wrong: number; avg_net: number }>; avg_net?: number; puan_turleri_avgs?: Record<string, number>; sinif_avgs?: Record<string, any>; kurum_ad?: string; sube_ad?: string }>(`${BASE}/${examId}/analysis/rankings/${qs}`);
  },

  /** Madde (soru) analizi */
  questions: (examId: number, sessionId?: number, sectionId?: number, booklet?: string) => {
    const params = new URLSearchParams();
    if (sessionId) params.set('session_id', String(sessionId));
    if (sectionId) params.set('section_id', String(sectionId));
    if (booklet) params.set('booklet', booklet);
    const qs = params.toString() ? `?${params}` : '';
    return request<{
      questions: QuestionAnalysis[];
      total_students: number;
      available_booklets?: string[];
      active_booklet?: string;
    }>(`${BASE}/${examId}/analysis/questions/${qs}`);
  },

  /** Strateji önerileri */
  strategy: (examId: number, sessionId?: number) => {
    const qs = sessionId ? `?session_id=${sessionId}` : '';
    return request<{ strategies: StrategyItem[] }>(`${BASE}/${examId}/analysis/strategy/${qs}`);
  },

  /** Karşılaştırmalı analiz */
  comparison: (examId: number) =>
    request<{ comparisons: ComparisonItem[] }>(`${BASE}/${examId}/analysis/comparison/`),

  /** Sıralama listesini Excel/CSV olarak indir */
  exportRankings: async (
    format: 'xlsx' | 'csv',
    examId: number,
    sessionId?: number,
    rankingYear?: number,
    alan?: string | null,
  ): Promise<Blob> => {
    const params = new URLSearchParams();
    params.set('format', format);
    if (sessionId) params.set('session_id', String(sessionId));
    if (rankingYear) params.set('ranking_year', String(rankingYear));
    if (alan) params.set('alan', alan);
    const res = await fetch(`${BASE}/${examId}/analysis/rankings/?${params}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      throw new Error(format === 'xlsx' ? 'Excel dışa aktarma başarısız' : 'CSV dışa aktarma başarısız');
    }
    return res.blob();
  },

  downloadKarnePdf: async (examId: number, answerId: number, rankingYear?: number) => {
    const params = new URLSearchParams();
    if (rankingYear) params.set('ranking_year', String(rankingYear));
    const qs = params.toString() ? `?${params}` : '';
    const res = await fetch(`${BASE}/${examId}/analysis/students/${answerId}/karne-pdf/${qs}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) throw new Error('Karne PDF indirilemedi');
    const blob = await res.blob();
    const name = filenameFromDisposition(res.headers.get('content-disposition'), `karne-${answerId}.pdf`);
    await downloadPdfBlob(blob, name);
  },

  downloadKarnelerPdf: async (examId: number, answerIds: number[], rankingYear?: number) => {
    if (!answerIds.length) throw new Error('İndirilecek öğrenci seçilmedi');
    const params = new URLSearchParams();
    params.set('answer_ids', answerIds.join(','));
    if (rankingYear) params.set('ranking_year', String(rankingYear));
    const res = await fetch(`${BASE}/${examId}/analysis/students/karneler-pdf/?${params}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || 'Karneler PDF indirilemedi');
    }
    const blob = await res.blob();
    const name = filenameFromDisposition(res.headers.get('content-disposition'), `karneler-${examId}.pdf`);
    await downloadPdfBlob(blob, name);
  },

  karneNotifyPreview: (examId: number, answerId: number, rankingYear?: number) => {
    const qs = rankingYear ? `?ranking_year=${rankingYear}` : '';
    return request<KarneNotifyPreviewResponse>(
      `${BASE}/${examId}/analysis/students/${answerId}/notify-preview/${qs}`,
    );
  },

  karneNotifyBulkPreview: (examId: number, answerIds: number[]) => {
    const params = new URLSearchParams();
    params.set('answer_ids', answerIds.join(','));
    return request<KarneBulkPreviewResponse>(
      `${BASE}/${examId}/analysis/students/notify-bulk-preview/?${params}`,
    );
  },

  karneNotifyBulkStart: (
    examId: number,
    payload: { answer_ids: number[]; expected_recipients: number },
  ) => {
    return request<KarneBulkStartResponse>(
      `${BASE}/${examId}/analysis/students/notify-bulk-start/`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  karneNotifyBulkQueue: (
    examId: number,
    payload: {
      answer_ids: number[];
      include_veli: boolean;
      include_student: boolean;
      expected_recipients: number;
    },
    rankingYear?: number,
  ) => {
    const qs = rankingYear ? `?ranking_year=${rankingYear}` : '';
    return request<KarneBulkQueueResponse>(
      `${BASE}/${examId}/analysis/students/notify-bulk-queue/${qs}`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  karneNotifyBulkProgress: (examId: number) => {
    return request<{ success: boolean; error?: string; data?: KarneBulkProgress }>(
      `${BASE}/${examId}/analysis/students/notify-bulk-progress/`,
    );
  },

  karneNotifyBulkSend: (
    examId: number,
    payload: {
      answer_ids: number[];
      include_veli: boolean;
      include_student: boolean;
      campaign_id?: string;
      expected_recipients?: number;
    },
    rankingYear?: number,
  ) => {
    const qs = rankingYear ? `?ranking_year=${rankingYear}` : '';
    return request<KarneBulkSendResponse>(
      `${BASE}/${examId}/analysis/students/notify-bulk/${qs}`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },

  karneNotifySend: (
    examId: number,
    answerId: number,
    payload: { veli_ids: number[]; include_student: boolean },
    rankingYear?: number,
  ) => {
    const qs = rankingYear ? `?ranking_year=${rankingYear}` : '';
    return request<KarneNotifySendResponse>(
      `${BASE}/${examId}/analysis/students/${answerId}/notify/${qs}`,
      { method: 'POST', body: JSON.stringify(payload) },
    );
  },
};

export interface KarneNotifyRecipient {
  recipient_type: 'veli' | 'ogrenci' | string;
  ogrenci_id: number;
  veli_id: number | null;
  display_name: string;
  telefon: string;
  body: string;
  skip_reason: string;
}

export interface KarneNotifyPreviewResponse {
  success: boolean;
  error?: string;
  data?: {
    exam_id: number;
    answer_id: number;
    exam_name: string;
    student_name: string;
    pdf_title: string;
    send_mode: 'document' | 'meta_template' | string;
    meta_template_veli?: string;
    meta_template_ogrenci?: string;
    recipients: KarneNotifyRecipient[];
  };
}

export interface KarneBulkStudentRow {
  answer_id: number;
  student_name: string;
  veli_count: number;
  has_student: boolean;
  skip_reason: string;
  send_mode?: string;
}

export interface KarneBulkPreviewResponse {
  success: boolean;
  error?: string;
  data?: {
    exam_id: number;
    exam_name: string;
    students: KarneBulkStudentRow[];
    sendable: number;
    total: number;
    veli_total?: number;
    ogrenci_total?: number;
    kisi_total?: number;
    scheduled_warning?: ExamPublishDispatch | null;
  };
}

export interface KarneBulkStartResponse {
  success: boolean;
  error?: string;
  data?: {
    campaign_id: string;
    expected_recipients: number;
  };
}

export interface KarneBulkQueueResponse {
  success: boolean;
  error?: string;
  data?: {
    queued: number;
    campaign_id: string | null;
    already: boolean;
  };
}

export interface KarneBulkProgress {
  state: 'idle' | 'running' | 'done' | 'error';
  students_total: number;
  students_done: number;
  sent: number;
  skipped: number;
  campaign_id?: string | null;
  error?: string;
}

export interface KarneBulkSendResponse {
  success: boolean;
  error?: string;
  data?: {
    sent: number;
    skipped: number;
    errors: string[];
    campaign_id?: string | null;
    schedule_cancelled?: boolean;
    student_results?: Array<{
      answer_id: number;
      student_name: string;
      sent: number;
      errors: string[];
    }>;
  };
}

export interface KarneNotifySendResponse {
  success: boolean;
  error?: string;
  data?: {
    sent: number;
    skipped: number;
    errors: string[];
    sent_details?: Array<{
      recipient_type: string;
      display_name: string;
      telefon: string;
      message_status: string;
    }>;
  };
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (star?.[1]) {
    try { return decodeURIComponent(star[1]); } catch { /* ignore */ }
  }
  const plain = header.match(/filename="([^"]+)"/i);
  return plain?.[1] || fallback;
}

// ── Öğrenci Sınav Sekmesi API ───────────────────────────────────────────────

const STUDENT_EXAM_BASE = '/api/coaching/olcme-degerlendirme/student-exams';

export type ParentReportTheme = 'midnight' | 'brand' | 'print';
export type ParentReportTone = 'supportive' | 'balanced' | 'focused';

export interface ParentExamReportOptions {
  scope?: 'both' | 'TYT' | 'AYT' | 'LGS' | 'CLASS';
  window?: 'last_3' | 'last_5' | 'last_10' | 'all';
  date_from?: string;
  date_to?: string;
  theme?: ParentReportTheme;
  tone?: ParentReportTone;
  custom_title?: string;
  recipient_greeting?: string;
  excluded_exam_ids?: number[];
  include_kurum_avg?: boolean;
  include_progress_bridge?: boolean;
  include_net_breakdown?: boolean;
  include_exam_table?: boolean;
  include_error_profile?: boolean;
  include_strengths?: boolean;
  include_study_focus?: boolean;
  include_assignments?: boolean;
  include_attendance?: boolean;
  include_ranking?: boolean;
  coach_note?: string;
}

export interface ParentExamReportCandidateExam {
  exam_id: number;
  group: string;
  group_label: string;
  name: string;
  date: string | null;
  date_label: string;
  net: number;
  excluded: boolean;
}

export interface ParentExamReportRecipient {
  veli_id: number;
  display_name: string;
  relation: string;
  phone: string;
  masked_phone: string;
  is_default: boolean;
  can_send: boolean;
  skip_reason: string | null;
}

export interface ParentExamReportPreviewData {
  meta: {
    student_id: number;
    student_name: string;
    student_no: string;
    sinif_ad: string;
    alan_ad: string;
    kurum_ad: string;
    sube_ad: string;
    egitim_yili: string;
    coach_name: string;
    period_label: string;
    generated_at: string;
    generated_date_label: string;
    available_groups: string[];
    included_groups: string[];
  };
  options: Required<Omit<ParentExamReportOptions, 'date_from' | 'date_to'>> & {
    date_from: string | null;
    date_to: string | null;
  };
  tracks: Array<{
    group: string;
    label: string;
    short_label: string;
    kpi: {
      exam_count: number;
      latest_net: number;
      avg_net: number;
      max_net: number;
      min_net: number;
      trend_delta: number | null;
      prev_delta: number | null;
      kurum_avg_net: number | null;
      vs_kurum_delta: number | null;
    };
  }>;
  available_exams: ParentExamReportCandidateExam[];
  assignments: { total: number; completed: number; overdue: number; avg_completion_pct: number } | null;
  coach_note: string;
  note_templates: Array<{ id: string; label: string; text: string }>;
  recipients: ParentExamReportRecipient[];
  default_whatsapp_caption: string;
  html: string;
  filename: string;
}

export const studentExamApi = {
  parentReportPreview: (studentId: number, body: ParentExamReportOptions, signal?: AbortSignal) =>
    request<{ success: boolean; data: ParentExamReportPreviewData }>(
      `${STUDENT_EXAM_BASE}/${studentId}/parent-report/preview/`,
      { method: 'POST', body: JSON.stringify(body), signal }
    ),

  parentReportPdf: async (studentId: number, body: ParentExamReportOptions) => {
    const res = await fetch(`${STUDENT_EXAM_BASE}/${studentId}/parent-report/pdf/`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...(await getMutatingHeaders()) },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || 'Veli raporu PDF indirilemedi');
    }
    const blob = await res.blob();
    const name = filenameFromDisposition(
      res.headers.get('content-disposition'),
      `veli-sinav-raporu-${studentId}.pdf`
    );
    await downloadPdfBlob(blob, name);
    return name;
  },

  parentReportSend: (
    studentId: number,
    body: ParentExamReportOptions & { veli_ids: number[]; whatsapp_caption?: string }
  ) =>
    request<{
      success: boolean;
      data: {
        sent: number;
        skipped: number;
        errors: string[];
        sent_details: Array<{ veli_id: number; display_name: string; phone: string; message_status: string }>;
        filename: string;
      };
    }>(`${STUDENT_EXAM_BASE}/${studentId}/parent-report/send/`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  studyAction: (studentId: number, body: {key: string; revision: string; status: string; note?: string; filters: unknown}) =>
    request<{id: number; status: string; assignment_id: number | null}>(`${STUDENT_EXAM_BASE}/${studentId}/study-action/`, {method: 'POST', body: JSON.stringify(body)}),
  studyActionDetail: (studentId: number, actionId: number) =>
    request<{id: number; status: string; assignment_id: number | null; snapshot: {subject: string; topic: string; name: string; reason: string}; note: string}>(`${STUDENT_EXAM_BASE}/${studentId}/study-action/?action_id=${actionId}`),
  /** Öğrencinin girdiği tüm sınavlar + KPI + trend */
  results: (studentId: number, examType?: string, rankingYear?: number, signal?: AbortSignal, light = false) => {
    const params = new URLSearchParams();
    if (examType) params.set('exam_type', examType);
    if (light) params.set('light', '1');
    if (rankingYear) params.set('ranking_year', String(rankingYear));
    const qs = params.toString() ? `?${params}` : '';
    return request<StudentExamResponse>(`${STUDENT_EXAM_BASE}/${studentId}/${qs}`, {signal});
  },

  development: (
    studentId: number,
    params?: {
      examType?: string;
      window?: string;
      examIds?: number[];
      dateFrom?: string;
      dateTo?: string;
    },
    signal?: AbortSignal
  ) => {
    const qs = new URLSearchParams();
    if (params?.examType) qs.set('exam_type', params.examType);
    if (params?.window) qs.set('window', params.window);
    if (params?.examIds?.length) qs.set('exam_ids', params.examIds.join(','));
    if (params?.dateFrom) qs.set('date_from', params.dateFrom);
    if (params?.dateTo) qs.set('date_to', params.dateTo);
    const suffix = qs.toString() ? `?${qs}` : '';
    return request<DevelopmentResponse>(`${STUDENT_EXAM_BASE}/${studentId}/development/${suffix}`, {signal});
  },
};

// ── Müfredat / Kazanım API ──────────────────────────────────────────────────

const CURRICULUM_BASE = '/api/coaching/olcme-degerlendirme/curriculum';

export const curriculumApi = {
  /** Ders listesi (özet) */
  listSubjects: (examType?: string, band?: string, program?: string) => {
    const params = new URLSearchParams();
    if (examType) params.set('exam_type', examType);
    if (band) params.set('band', band);
    if (program) params.set('program', program);
    const qs = params.toString() ? `?${params}` : '';
    return request<SubjectItem[]>(`${CURRICULUM_BASE}/subjects/${qs}`);
  },

  /** Ders detayı (tüm konu/kazanım ağacı) */
  getSubject: (subjectId: number, program?: string) => {
    const qs = program ? `?program=${encodeURIComponent(program)}` : '';
    return request<SubjectItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/${qs}`);
  },

  /** Yeni ders oluştur */
  createSubject: (data: { code: string; name: string; display_name?: string; exam_type_filter?: string; order?: number }) =>
    request<SubjectItem>(`${CURRICULUM_BASE}/subjects/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Ders güncelle */
  updateSubject: (subjectId: number, data: Partial<SubjectItem>) =>
    request<SubjectItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  /** Ders sil */
  deleteSubject: (subjectId: number) =>
    request<void>(`${CURRICULUM_BASE}/subjects/${subjectId}/`, { method: 'DELETE' }),

  /** Konu listesi */
  listTopics: (subjectId: number) =>
    request<TopicItem[]>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/`),

  /** Yeni konu oluştur */
  createTopic: (subjectId: number, data: { code?: string; name: string; order?: number; program?: string; outcomes?: object[] }) =>
    request<TopicItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Konu güncelle */
  updateTopic: (subjectId: number, topicId: number, data: { code?: string; name?: string; order?: number }) =>
    request<TopicItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  /** Konu sil */
  deleteTopic: (subjectId: number, topicId: number) =>
    request<void>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/`, { method: 'DELETE' }),

  /** Konuları yeniden sırala (drag & drop) — tüm kodlar otomatik yeniden numaralanır */
  reorderTopics: (subjectId: number, topicIds: number[]) =>
    request<SubjectItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/reorder-topics/`, {
      method: 'POST',
      body: JSON.stringify({ topic_ids: topicIds }),
    }),

  /** Toplu kazanım eşleştirme (backend akıllı eşleştirme) */
  matchOutcomes: (subjectId: number, texts: string[]) =>
    request<{ results: MatchResult[] }>(`${CURRICULUM_BASE}/subjects/${subjectId}/match-outcomes/`, {
      method: 'POST',
      body: JSON.stringify({ texts }),
    }),

  /** Kazanım listesi */
  listOutcomes: (subjectId: number, topicId: number) =>
    request<OutcomeItem[]>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/outcomes/`),

  /** Yeni kazanım oluştur */
  createOutcome: (subjectId: number, topicId: number, data: { code?: string; text: string; order?: number; sub_outcomes?: object[] }) =>
    request<OutcomeItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/outcomes/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Kazanım güncelle */
  updateOutcome: (subjectId: number, topicId: number, outcomeId: number, data: { code?: string; text?: string; order?: number; is_active?: boolean }) =>
    request<OutcomeItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/outcomes/${outcomeId}/`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  /** Kazanım sil */
  deleteOutcome: (subjectId: number, topicId: number, outcomeId: number) =>
    request<void>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/outcomes/${outcomeId}/`, { method: 'DELETE' }),

  /** Alt kazanım oluştur */
  createSubOutcome: (subjectId: number, topicId: number, outcomeId: number, data: { code?: string; text: string; order?: number }) =>
    request<SubOutcomeItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/outcomes/${outcomeId}/sub-outcomes/`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  /** Alt kazanım güncelle */
  updateSubOutcome: (subjectId: number, topicId: number, outcomeId: number, subId: number, data: { code?: string; text?: string; order?: number; is_active?: boolean }) =>
    request<SubOutcomeItem>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/outcomes/${outcomeId}/sub-outcomes/${subId}/`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),

  /** Alt kazanım sil */
  deleteSubOutcome: (subjectId: number, topicId: number, outcomeId: number, subId: number) =>
    request<void>(`${CURRICULUM_BASE}/subjects/${subjectId}/topics/${topicId}/outcomes/${outcomeId}/sub-outcomes/${subId}/`, { method: 'DELETE' }),

  /** JSON formatında toplu içe aktarım */
  bulkImport: (data: { subject_id: number; topics: object[] }) =>
    request<{ message: string; stats: { topics: number; outcomes: number; sub_outcomes: number }; subject: SubjectItem }>(
      `${CURRICULUM_BASE}/bulk-import/`,
      { method: 'POST', body: JSON.stringify(data) },
    ),

  downloadCatalog: async (codes?: string[]) => {
    const qs = codes?.length ? `?codes=${encodeURIComponent(codes.join(','))}` : '';
    const res = await fetch(`${CURRICULUM_BASE}/catalog/export/${qs}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || 'Katalog indirilemedi.');
    }
    const blob = await res.blob();
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const { downloadBlob } = await import('@/lib/download-file');
    downloadBlob(blob, `kazanim-katalogu-${stamp}.json`);
  },

  downloadOutcomesExcel: async (program: string, subjectCodes?: string[]) => {
    const params = new URLSearchParams({ program });
    if (subjectCodes?.length) params.set('subjects', subjectCodes.join(','));
    const res = await fetch(`${CURRICULUM_BASE}/catalog/export-excel/?${params}`, {
      credentials: 'include',
      headers: getContextHeaders(),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || 'Excel indirilemedi.');
    }
    const blob = await res.blob();
    const name = program === 'maarif' ? 'kazanimlar-maarif-modeli.xlsx' : 'kazanimlar-2018-programi.xlsx';
    const { downloadBlob } = await import('@/lib/download-file');
    downloadBlob(blob, name);
  },

  importCatalog: async (
    file: File,
    mode: 'replace' | 'merge',
    dryRun = false,
    program?: string,
    subjectCodes?: string[],
  ) => {
    const form = new FormData();
    form.append('file', file);
    form.append('mode', mode);
    if (program) form.append('program', program);
    if (subjectCodes?.length) form.append('subjects', subjectCodes.join(','));
    if (dryRun) form.append('dry_run', '1');
    const res = await fetch(`${CURRICULUM_BASE}/catalog/import/`, {
      method: 'POST',
      credentials: 'include',
      headers: await getMutatingHeaders(),
      body: form,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error || 'Katalog yüklenemedi.');
    }
    return res.json() as Promise<{
      ok: boolean;
      message: string;
      dry_run: boolean;
      mode: string;
      counts: { subjects: number; topics: number; outcomes: number; sub_outcomes: number };
      imported?: { subjects: number; topics: number; outcomes: number; sub_outcomes: number };
      subjects?: { code: string; name: string; topics: number }[];
    }>;
  },

  /** Metin formatında toplu içe aktarım (kopyala-yapıştır) */
  bulkTextImport: (data: { subject_id: number; text: string; program?: string }) =>
    request<{ message: string; stats: { topics: number; outcomes: number; sub_outcomes: number }; subject: SubjectItem }>(
      `${CURRICULUM_BASE}/bulk-text-import/`,
      { method: 'POST', body: JSON.stringify(data) },
    ),

  /** Dersi sınav bölümüne bağla */
  linkSection: (subjectId: number, sectionId: number) =>
    request<{ message: string; section_id: number; subject_id: number }>(
      `${CURRICULUM_BASE}/link-section/`,
      { method: 'POST', body: JSON.stringify({ subject_id: subjectId, section_id: sectionId }) },
    ),

  /** Sınav bölümünden ders bağlantısını kaldır */
  unlinkSection: (sectionId: number) =>
    request<{ message: string; section_id: number }>(
      `${CURRICULUM_BASE}/unlink-section/`,
      { method: 'POST', body: JSON.stringify({ section_id: sectionId }) },
    ),
};

const PUAN_AYAR_BASE = '/api/coaching/olcme-degerlendirme/puan-ayarlari';

export const puanAyarlariApi = {
  get: () => request<PuanAyarlari>(`${PUAN_AYAR_BASE}/`),

  updateDefault: (default_puan_yili: number) =>
    request<PuanAyarlari>(`${PUAN_AYAR_BASE}/`, {
      method: 'PATCH',
      body: JSON.stringify({ default_puan_yili }),
    }),

  getYear: (year: number) =>
    request<PuanYilSeti>(`${PUAN_AYAR_BASE}/katsayilar/${year}/`),

  saveYear: (year: number, sets: Partial<Record<KatsayiKind, { coefficients: Record<string, number> }>>) =>
    request<PuanYilSeti>(`${PUAN_AYAR_BASE}/katsayilar/${year}/`, {
      method: 'PUT',
      body: JSON.stringify({ sets }),
    }),

  resetYear: (year: number) =>
    request<PuanYilSeti>(`${PUAN_AYAR_BASE}/katsayilar/${year}/reset/`, {
      method: 'POST',
    }),
};

const OTURUM_AYAR_BASE = '/api/coaching/olcme-degerlendirme/oturum-ayarlari';

export type OturumSeviyeAyar = {
  sinif_seviyesi_id: number;
  sinif_seviyesi: string;
  kod: string;
  aktif_mi?: boolean;
  preference: 'HAFTA_ICI' | 'HAFTA_SONU';
  fallback: 'HAFTA_ICI' | 'HAFTA_SONU';
};

export type OturumOgrenciAyar = {
  ogrenci_id: number;
  full_name: string;
  tc_kimlik_no: string;
  sinif: string;
  sinif_seviyesi_id: number | null;
  sinif_seviyesi: string;
  preference: 'HAFTA_ICI' | 'HAFTA_SONU';
  is_override: boolean;
};

export const oturumAyarlariApi = {
  seviyeler: () => request<{ items: OturumSeviyeAyar[] }>(`${OTURUM_AYAR_BASE}/seviyeler/`),

  saveSeviyeler: (items: { sinif_seviyesi_id: number; preference: string }[]) =>
    request<{ items: OturumSeviyeAyar[] }>(`${OTURUM_AYAR_BASE}/seviyeler/`, {
      method: 'PUT',
      body: JSON.stringify({ items }),
    }),

  ogrenciler: (params?: { paket_id?: number | ''; seviye_id?: number | ''; group?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.paket_id) qs.set('paket_id', String(params.paket_id));
    if (params?.seviye_id) qs.set('seviye_id', String(params.seviye_id));
    if (params?.group) qs.set('group', params.group);
    if (params?.q) qs.set('q', params.q);
    const suffix = qs.toString() ? `?${qs}` : '';
    return request<{ items: OturumOgrenciAyar[]; paketler: { id: number; ad: string }[] }>(
      `${OTURUM_AYAR_BASE}/ogrenciler/${suffix}`,
    );
  },

  patchOgrenci: (ogrenciId: number, preference: 'HAFTA_ICI' | 'HAFTA_SONU' | 'default') =>
    request<{ items: OturumOgrenciAyar[]; paketler: { id: number; ad: string }[] }>(
      `${OTURUM_AYAR_BASE}/ogrenciler/`,
      { method: 'PATCH', body: JSON.stringify({ ogrenci_id: ogrenciId, preference }) },
    ),
};

const OPTIK_BASE = '/api/coaching/olcme-degerlendirme/optik-formlar';

async function downloadOptik(url: string, init: RequestInit, fallback: string) {
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: { ...getContextHeaders(), ...(init.headers || {}) },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { error?: string })?.error || 'PDF indirilemedi.');
  }
  const blob = await res.blob();
  const name = filenameFromDisposition(res.headers.get('content-disposition'), fallback);
  await downloadPdfBlob(blob, name);
}

export const optikFormApi = {
  list: () => request<OptikFormOzet[]>(`${OPTIK_BASE}/`),

  detail: (id: number) => request<OptikFormDetay>(`${OPTIK_BASE}/${id}/`),

  create: async (ad: string, pdf: File, preset: string) => {
    const form = new FormData();
    form.append('ad', ad);
    form.append('pdf', pdf);
    if (preset) form.append('preset', preset);
    const res = await fetch(`${OPTIK_BASE}/`, {
      method: 'POST',
      credentials: 'include',
      headers: await getMutatingHeaders(),
      body: form,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as { error?: string })?.error || 'Form kaydedilemedi.');
    }
    return res.json() as Promise<OptikFormDetay>;
  },

  update: (id: number, data: Partial<OptikFormDetay> & { preset?: string }) =>
    request<OptikFormDetay>(`${OPTIK_BASE}/${id}/`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  saveAlanlar: (id: number, alanlar: OptikFormDetay['alanlar']) =>
    request<OptikFormDetay>(`${OPTIK_BASE}/${id}/alanlar/`, {
      method: 'PUT',
      body: JSON.stringify({ alanlar }),
    }),

  remove: (id: number) => request<void>(`${OPTIK_BASE}/${id}/`, { method: 'DELETE' }),

  preview: (id: number) => downloadOptik(`${OPTIK_BASE}/${id}/onizleme/`, { method: 'POST' }, 'optik-onizleme.pdf'),

  yazdir: (examId: number, formId: number, participantIds: number[]) =>
    downloadOptik(`${BASE}/${examId}/optik-yazdir/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ form_id: formId, participant_ids: participantIds }),
    }, 'optik.pdf'),
};
