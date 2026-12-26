// ─────────────────────────────────────────────────────────────────────────────
//  Ölçme & Değerlendirme — TypeScript Tip Tanımları
//  frontend/components/olcme/types.ts
// ─────────────────────────────────────────────────────────────────────────────

// ── Sabitler ─────────────────────────────────────────────────────────────────

export const EXAM_TYPES = [
  { value: 'YKS_TYT',     label: 'YKS – TYT (Temel Yeterlilik)' },
  { value: 'TYT_11',      label: '11. Sınıf TYT' },
  { value: 'YKS_AYT',     label: 'YKS – AYT (Alan Yeterlilik)' },
  { value: 'AYT_11',      label: '11. Sınıf AYT' },
  { value: 'LGS',         label: 'LGS (8. Sınıf)' },
  { value: 'LGS_7',       label: 'LGS (7. Sınıf)' },
  { value: 'DENEME',      label: 'Deneme Sınavı' },
  { value: 'KURUM_ICI',   label: 'Kurum İçi Sınav' },
  { value: 'KONU_TARAMA', label: 'Konu Tarama' },
  { value: 'KAZANIM',     label: 'Kazanım Sınavı' },
  { value: 'OZEL',        label: 'Özel Sınav' },
] as const;

export type ExamTypeValue = typeof EXAM_TYPES[number]['value'];

/** LGS 7 ve 8. sınıf: 3 yanlış 1 doğruyu götürür. YKS: 4 yanlış. */
export function defaultWrongAnswerCount(examType: string): string {
  return examType === 'LGS' || examType === 'LGS_7' ? '3' : '4';
}

/** Şablon süreleri — backend exam_templates._DEFAULT_DURATIONS ile aynı. */
const DEFAULT_EXAM_DURATIONS: Record<string, number> = {
  YKS_TYT: 165,
  TYT_11: 165,
  YKS_AYT: 180,
  AYT_11: 165,
  LGS: 155,
  LGS_7: 155,
  DENEME: 165,
  KURUM_ICI: 90,
  KONU_TARAMA: 45,
  KAZANIM: 30,
  OZEL: 60,
};

export function defaultExamDuration(examType: string): number {
  return DEFAULT_EXAM_DURATIONS[examType] ?? 60;
}

export const OPTIONAL_PHILOSOPHY_EXAM_TYPES = ['YKS_TYT', 'TYT_11', 'YKS_AYT', 'DENEME'] as const;

export function examSupportsOptionalPhilosophy(examType: string): boolean {
  return (OPTIONAL_PHILOSOPHY_EXAM_TYPES as readonly string[]).includes(examType);
}

export function optionalPhilosophyHint(examType: string): string {
  return examType === 'YKS_AYT'
    ? 'Sosyal Bilimler-2 içinde, Din Kültürü sonrası 6 soru'
    : 'Sosyal Bilimler içinde, Din Kültürü sonrası 5 soru';
}

export const EXAM_STATUS = [
  { value: 'DRAFT',            label: 'Taslak',                color: 'gray'   },
  { value: 'ANSWER_KEY_READY', label: 'Cevap Anahtarı Hazır', color: 'blue'   },
  { value: 'RESULTS_UPLOADED', label: 'Sonuçlar Yüklendi',    color: 'orange' },
  { value: 'COMPLETED',        label: 'Tamamlandı',            color: 'green'  },
] as const;

export type ExamStatusValue = typeof EXAM_STATUS[number]['value'];

export const BOOKLET_TYPES = [
  { value: 'NONE', label: 'Kitapçık Yok' },
  { value: 'AB',   label: 'A-B Kitapçığı' },
  { value: 'ABCD', label: 'A-B-C-D Kitapçığı' },
] as const;

export const SCHEDULE_PREFERENCES = [
  { value: 'HAFTA_ICI',  label: 'Hafta İçi' },
  { value: 'HAFTA_SONU', label: 'Hafta Sonu' },
  { value: 'FARKETMEZ',  label: 'Farketmez' },
] as const;

export type SchedulePreference = typeof SCHEDULE_PREFERENCES[number]['value'];

// ── Arayüzler ────────────────────────────────────────────────────────────────

export interface ExamSection {
  id: number;
  name: string;
  order: number;
  question_start: number;
  question_end: number;
  question_count: number;
  is_sub_section: boolean;
  parent_section: number | null;
  subject: number | null;
  sub_sections: ExamSection[];
}

export interface ExamSessionItem {
  id: number;
  name: string;
  order: number;
  session_date: string | null;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  schedule_preference: SchedulePreference;
  schedule_preference_display: string;
  description: string;
  question_count: number;
  sections_detail: ExamSection[];
}

export interface LookupItem {
  id: number;
  ad: string;
  kod?: string;
  seviye_id?: number;
  seviye_ad?: string;
  deneme_sayisi?: number;
  seviye_ids?: number[];
  student_count?: number;
}

export interface ExamListItem {
  id: number;
  name: string;
  exam_type: ExamTypeValue;
  exam_type_display: string;
  curriculum_band?: 'YKS' | 'LGS';
  status: ExamStatusValue;
  status_display: string;
  exam_date: string | null;
  duration_minutes: number | null;
  is_active: boolean;
  is_locked: boolean;
  is_template: boolean;
  section_count: number;
  total_questions: number;
  session_count: number;
  sinif_display: string;
  audience_display?: string;
  audience_packages?: string[];
  linked_tyt_exam: number | null;
  linked_tyt_exam_name: string | null;
  linked_ayt_exam?: number | null;
  linked_ayt_exam_name: string | null;
  answer_count: number;
  matched_count: number;
  unmatched_count: number;
  kurum_adi: string;
  sube_adi: string;
  egitim_yili_str: string;
  created_at: string;
}

export interface ExamListSummary {
  total: number;
  status_counts: Record<string, number>;
  unmatched_count: number;
  unmatched_exam_count?: number;
}

export interface ExamListPageResponse {
  results: ExamListItem[];
  count: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ExamRecipientOptions {
  include_veli: boolean;
  include_student: boolean;
  excluded_student_ids: number[];
  excluded_veli_ids: number[];
}

export interface ExamPublishDispatch {
  id: number;
  kind: 'karne' | 'answer_key';
  kind_label: string;
  status: 'pending' | 'sent' | 'overdue_unread' | 'cancelled';
  status_label: string;
  scheduled_at: string | null;
  sent_at: string | null;
  sent_count: number;
  skipped_count: number;
  last_error: string;
  ready: boolean;
  is_enabled: boolean;
  campaign_id: string | null;
  recipient_options?: ExamRecipientOptions;
}

export interface ExamPublishStatus {
  exam_id: number;
  graded: boolean;
  answer_key_ready: boolean;
  has_uploaded_pdf: boolean;
  karne_students: number;
  answer_key_students: number;
  karne: ExamPublishDispatch | null;
  answer_key: ExamPublishDispatch | null;
}

export interface ExamPublishRecipient {
  recipient_type: 'veli' | 'ogrenci' | string;
  ogrenci_id: number;
  veli_id: number | null;
  display_name: string;
  telefon: string;
  body: string;
  skip_reason: string;
}

export interface ExamPublishPreviewStudent {
  student_id: number | null;
  participant_id: number | null;
  answer_id: number | null;
  full_name: string;
  recipients: ExamPublishRecipient[];
}

export interface ExamPublishPreview {
  kind: 'karne' | 'answer_key';
  exam_id: number;
  exam_name: string;
  students: ExamPublishPreviewStudent[];
  preview_body: string;
  ready: boolean;
}

export interface ExamDetail extends ExamListItem {
  description: string;
  result_publish_date: string | null;
  answer_key_publish_date: string | null;
  wrong_answer_count: number;
  per_section_penalty: boolean;
  score_coefficients: Record<string, unknown>;
  puan_yili: number | null;
  include_optional_philosophy: boolean;
  booklet_type: string;
  booklet_type_display: string;
  booklet_auto_detect: boolean;
  linked_tyt_exam: number | null;
  linked_tyt_exam_name: string | null;
  kurum: number | null;
  sube: number | null;
  egitim_yili: number | null;
  sinif_ids: number[];
  deneme_hizmeti: number | null;
  deneme_paketi: number | null;
  participant_count?: number;
  answer_key_item_count?: number;
  answer_key_outcome_count?: number;
  sinif_seviyesi_ids?: number[];
  deneme_paketi_ids?: number[];
  rooms?: ExamRoomItem[];
  sections: ExamSection[];
  exam_sessions: ExamSessionItem[];
  updated_at: string;
}

export interface DenemeSalon {
  id: number;
  name: string;
  capacity: number;
  /** Bu salon seçilince sınav salonuna kopyalanan pasif sıra numaraları. */
  inactive_seats?: number[];
  /** Sınavlarda bu adla kaç kez kullanıldığı. */
  exam_usage_count?: number;
}

export interface ExamRoomItem {
  id?: number;
  name: string;
  capacity: number;
  /** Bu sınavda kullanılacak ilk fiziksel sıra. Varsayılan 1. */
  seat_start?: number;
  /** Öğrenciler arasında bırakılan boş sıra. 0 bitişik, 2 ise 1, 4, 7. */
  seat_gap?: number;
  /** Bu numaralara öğrenci yerleştirilmez. */
  inactive_seats?: number[];
  /** Boşsa salon her oturumda kullanılır. */
  exam_session_id?: number | null;
  /** Kayıt öncesi sihirbazda oturum sırası. */
  session_index?: number | null;
  seating_mode?: SeatingMode;
  order?: number;
}

export type ExamWaDeliveryState =
  | 'READ'
  | 'DELIVERED'
  | 'SENT'
  | 'SENDING'
  | 'PENDING'
  | 'FAILED'
  | 'CANCELLED';

export interface ExamWaStatus {
  status: ExamWaDeliveryState;
  has_failed: boolean;
  failed_reason?: string;
  at?: string | null;
  veli_status?: ExamWaDeliveryState | null;
  ogrenci_status?: ExamWaDeliveryState | null;
}

export interface ExamParticipantRow {
  id: number;
  student_id: number;
  ad: string;
  soyad: string;
  full_name: string;
  profil_foto?: string | null;
  tc_kimlik_no: string;
  telefon?: string;
  email?: string;
  veli_ad_soyad?: string;
  veli_telefon?: string;
  okul_no: string;
  sinif: string;
  program_label?: string;
  sinif_seviyesi_id: number | null;
  sinif_seviyesi: string;
  deneme_paketi_id: number | null;
  source: 'auto' | 'manual';
  room_id: number | null;
  room_name: string;
  seat_no: number | null;
  desk_no: string;
  seat_locked?: boolean;
  seat_stale?: boolean;
  kayit_pasif?: boolean;
  notified_at?: string | null;
  notified_seat_no?: number | null;
  wa_status?: ExamWaStatus | null;
  attendance: '' | 'present' | 'absent';
  exam_session_id?: number | null;
  exam_session_name?: string;
  schedule_preference?: SchedulePreference | '';
}

export interface ParticipantSearchHit {
  id: number;
  full_name: string;
  ad: string;
  soyad: string;
  profil_foto?: string | null;
  sinif_seviyesi?: string;
  on_list?: boolean;
  participant_id?: number | null;
  room_name?: string;
  seat_no?: number | null;
  in_other_session?: boolean;
  other_session_count?: number;
  other_session?: {
    participant_id: number;
    exam_session_id: number | null;
    exam_session_name: string;
    schedule_preference: string;
    schedule_preference_display: string;
    room_name: string;
    seat_no: number | null;
  } | null;
}

export interface PreviewStudent {
  student_id: number;
  ad: string;
  soyad: string;
  full_name: string;
  tc_kimlik_no?: string;
  okul_no?: string;
  sinif?: string;
  sinif_seviyesi_id?: number | null;
  sinif_seviyesi?: string;
  deneme_paketi_id?: number | null;
  source?: string;
  schedule_group?: 'HAFTA_ICI' | 'HAFTA_SONU';
  profil_foto?: string | null;
}

export type SeatingMode = 'sequential' | 'shuffle' | 'cross';

// ── Form Tipleri ─────────────────────────────────────────────────────────────

export interface ExamCreateForm {
  name: string;
  exam_type: ExamTypeValue | '';
  curriculum_band: 'YKS' | 'LGS';
  description: string;
  exam_date: string;
  result_publish_date: string;
  answer_key_publish_date: string;
  duration_minutes: string;
  sinif_ids: number[];
  sinif_seviyesi_ids: number[];
  deneme_paketi_ids: number[];
  deneme_hizmeti: number | null;
  deneme_paketi: number | null;
  wrong_answer_count: string;
  per_section_penalty: boolean;
  puan_yili: number | null;
  include_optional_philosophy: boolean;
  booklet_type: string;
  booklet_auto_detect: boolean;
  apply_template: boolean;
}

export const EXAM_CREATE_FORM_DEFAULT: ExamCreateForm = {
  name:                        '',
  exam_type:                   '',
  curriculum_band:             'YKS',
  description:                 '',
  exam_date:                   '',
  result_publish_date:         '',
  answer_key_publish_date:     '',
  duration_minutes:            '',
  sinif_ids:            [],
  sinif_seviyesi_ids:   [],
  deneme_paketi_ids:    [],
  deneme_hizmeti:       null,
  deneme_paketi:        null,
  wrong_answer_count:   '4',
  per_section_penalty:  true,
  puan_yili:            null,
  include_optional_philosophy: true,
  booklet_type:         'AB',
  booklet_auto_detect:  true,
  apply_template:       true,
};

export interface SessionCreateForm {
  name: string;
  order: number;
  session_date: string;
  start_time: string;
  end_time: string;
  duration_minutes: string;
  schedule_preference: SchedulePreference;
  description: string;
  section_ids: number[];
}

// ── Cevap Anahtarı ───────────────────────────────────────────────────────────

export const ANSWER_CHOICES = [
  { value: 'A', label: 'A' },
  { value: 'B', label: 'B' },
  { value: 'C', label: 'C' },
  { value: 'D', label: 'D' },
  { value: 'E', label: 'E' },
  { value: 'EMPTY', label: 'Boş' },
  { value: 'INVALID', label: 'İptal' },
] as const;

/** '' → doğru cevabı henüz girilmemiş satır (yalnız kazanım işaretli olabilir). */
export type AnswerChoice = typeof ANSWER_CHOICES[number]['value'] | '';

export interface AnswerKeyItem {
  id: number;
  question_number: number;
  correct_answer: AnswerChoice;
  is_cancelled: boolean;
  section: number;
  section_name: string;
  outcome: number | null;
  sub_outcome: number | null;
  outcome_code: string;
  outcome_text: string;
  topic_name?: string;
  imported_outcome_text: string;
  b_question_number: number | null;
}

export interface AnswerKey {
  id: number;
  exam: number;
  booklet: string;
  booklet_display: string;
  is_primary: boolean;
  items: AnswerKeyItem[];
  created_at: string;
  updated_at: string;
}

export interface BulkAnswerKeyRow {
  question_number: number;
  correct_answer: AnswerChoice;
  is_cancelled?: boolean;
  outcome_id?: number | null;
  sub_outcome_id?: number | null;
  imported_outcome_text?: string;
  b_question_number?: number | null;
}

export interface BulkAnswerKeyPayload {
  booklet: string;
  items: BulkAnswerKeyRow[];
  b_items?: BulkAnswerKeyRow[];
  c_items?: BulkAnswerKeyRow[];
  d_items?: BulkAnswerKeyRow[];
  rebuild_b_from_mapping?: boolean;
}

export interface SubOutcomeItem {
  id: number;
  code: string;
  text: string;
  order: number;
  is_active: boolean;
}

export interface OutcomeItem {
  id: number;
  code: string;
  text: string;
  order?: number;
  is_active?: boolean;
  sub_outcomes?: SubOutcomeItem[];
  sub_outcome_count?: number;
  /** Seçim bir alt kazanımsa: üst kazanım id'si `id`, bu alan alt kayıt id'si. */
  sub_outcome_id?: number | null;
}

export interface TopicItem {
  id: number;
  code?: string;
  name: string;
  program?: string;
  outcomes: OutcomeItem[];
  outcome_count?: number;
}

export interface UnitItem {
  id: number;
  name: string;
  topics: TopicItem[];
}

export interface SubjectItem {
  id: number;
  code: string;
  name: string;
  display_name?: string;
  exam_type_filter?: string;
  order?: number;
  units?: UnitItem[];
  topics?: TopicItem[];
  topic_count?: number;
  outcome_count?: number;
  total_outcomes?: number;
  total_sub_outcomes?: number;
  linked_sections?: { id: number; exam_name: string; section_name: string }[];
}

/** Backend akıllı eşleştirme sonucu */
export interface MatchResult {
  input_text: string;
  outcome_id: number | null;
  sub_outcome_id?: number | null;
  outcome_code: string | null;
  outcome_text: string | null;
  topic_name: string | null;
  match_score: number;
  match_type: 'topic' | 'outcome' | 'sub_outcome' | 'created' | null;
  /** bulk-assign-outcomes: satır için müfredata yeni kazanım açıldı mı */
  created?: boolean;
}

// ── Sonuç Yükleme (DAT Upload) ──────────────────────────────────────────────

export interface FieldMapping {
  field: string; // 'ogrenci_no' | 'tc_kimlik' | 'ad_soyad' | 'cevaplar' | 'ders_{section_id}'
  start: number;
  end: number;
  label: string;
}

export const FIELD_LABELS: Record<string, string> = {
  ogrenci_no: 'Öğrenci No',
  tc_kimlik: 'TC Kimlik',
  ad_soyad: 'Ad Soyad',
  cevaplar: 'Cevaplar',
};

export interface MappingTemplate {
  id: number;
  name: string;
  exam_type: string;
  mappings: FieldMapping[];
  first_line_is_header: boolean;
  student_id_field: string;
  created_at: string;
  updated_at: string;
}

export interface DATUploadResponse {
  session_id: number;
  filename: string;
  total_lines: number;
  preview_lines: string[];
  preview_truncated?: boolean;
}

export interface DATParsePayload {
  field_mappings: FieldMapping[];
  first_line_is_header: boolean;
  student_id_field: string;
}

export interface SectionNet {
  [sectionName: string]: number;
}

export interface DATParseResultRow {
  id: number;
  row: number;
  ogrenci_no: string;
  tc_kimlik: string;
  student_id: string;
  student_name: string;
  booklet: string;
  booklet_auto_detected: boolean;
  matched_student_id: number | null;
  matched_student_name: string | null;
  match_score: number;
  match_method: string;
  match_status?: 'matched' | 'manual' | 'pending' | 'conflict' | 'not_found';
  suggestion_count?: number;
  top_suggestion?: MatchSuggestion | null;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  total_net: number;
  section_nets: SectionNet;
}

export interface DATParseResponse {
  success: boolean;
  total_rows: number;
  matched_count: number;
  unmatched_count: number;
  results: DATParseResultRow[];
  session: DATSessionItem;
}

export type AuditFlag =
  | 'absent_with_result'
  | 'unlisted'
  | 'duplicate_raw'
  | 'booklet_suspect'
  | 'low_fill'
  | 'single_choice'
  | 'invalid_chars'
  | 'weak_match';

export interface BookletSuspect {
  answer_id: number;
  student_name: string;
  current_booklet: string;
  suggested_booklet: string;
  current_net: number;
  suggested_net: number;
  diff: number;
}

export interface MissingPresentStudent {
  student_id: number;
  full_name: string;
  okul_no: string;
  room_name: string;
  seat_no: number | null;
}

export interface SessionAuditReport {
  session_id: number;
  total_rows: number;
  total_questions: number;
  has_roster: boolean;
  issue_row_count: number;
  total_warnings: number;
  can_realign: boolean;
  counts: {
    absent_with_result: number;
    unlisted: number;
    missing_present: number;
    duplicate_raw: number;
    booklet_suspect: number;
    low_fill: number;
    single_choice: number;
    invalid_chars: number;
    weak_match: number;
    booklet_auto: number;
    unmatched: number;
  };
  row_flags: Record<string, AuditFlag[]>;
  booklet_suspects: BookletSuspect[];
  invalid_char_details: Record<string, number>;
  missing_present: MissingPresentStudent[];
  missing_present_truncated: boolean;
}

export interface OpticalSheetItem {
  q: number;
  local_q: number;
  given: string;
  correct: string;
  result: 'correct' | 'wrong' | 'empty' | 'cancelled' | 'unknown';
}

export interface OpticalSheetSection {
  id: number;
  name: string;
  question_start: number;
  question_end: number;
  correct: number;
  wrong: number;
  empty: number;
  cancelled: number;
  net: number;
  items: OpticalSheetItem[];
}

export interface StudentOpticalSheet {
  id: number;
  session_id: number;
  raw_student_id: string;
  raw_student_name: string;
  raw_tc_kimlik: string;
  matched_student_id: number | null;
  matched_student_name: string | null;
  match_method: string;
  match_score: number;
  booklet: string;
  booklet_auto_detected: boolean;
  booklet_type: string;
  is_dual_dat: boolean;
  total_questions: number;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  total_net: number;
  sections: OpticalSheetSection[];
}

export interface DATSessionItem {
  id: number;
  exam: number;
  source_type?: 'DAT' | 'OMR';
  is_dual_dat?: boolean;
  original_filename: string;
  status: string;
  status_display: string;
  total_rows: number;
  matched_count: number;
  unmatched_count: number;
  error_count: number;
  field_mappings: FieldMapping[];
  student_id_field: string;
  created_at: string;
  updated_at: string;
}

export interface StudentSectionScoreItem {
  id: number;
  section: number;
  section_name: string;
  correct: number;
  wrong: number;
  empty: number;
  net: number;
}

export interface StudentAnswerItem {
  id: number;
  session: number;
  student: number | null;
  student_name: string;
  raw_student_id: string;
  raw_student_name: string;
  booklet: string;
  booklet_auto_detected: boolean;
  answers: Record<string, string>;
  comparison: Record<string, { given: string; correct: string; result: string }>;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  total_net: number;
  is_processed: boolean;
  section_scores: StudentSectionScoreItem[];
}

export interface StudentSearchResult {
  id: number;
  ad: string;
  soyad: string;
  tc_kimlik_no: string;
  full_name: string;
  okul_no?: string;
  sinif?: string;
  score?: number;
  reason?: string;
  confidence?: 'high' | 'medium' | 'low';
  selectable?: boolean;
}

export interface MatchSuggestion {
  id: number;
  ad: string;
  soyad: string;
  full_name: string;
  tc_kimlik_no: string;
  okul_no: string;
  sinif: string;
  score: number;
  match_score: number;
  match_method: string;
  reason: string;
  confidence: 'high' | 'medium' | 'low';
}

export interface MatchSuggestionsResponse {
  answer_id: number;
  dat: { name: string; ogrenci_no: string };
  suggestions: MatchSuggestion[];
}

// ── Analiz Tipleri ───────────────────────────────────────────────────────────

export interface AnalysisTrend {
  prev_exam_name: string;
  prev_avg_net: number;
  diff: number;
  direction: 'up' | 'down' | 'same';
}

export interface AnalysisSummary {
  exam_name: string;
  exam_type: string;
  exam_type_display: string;
  exam_date: string | null;
  total_questions: number;
  katilim: number;
  ortalama_net: number;
  medyan_net: number;
  max_net: number;
  min_net: number;
  std_sapma_net: number;
  ortalama_puan: number;
  max_puan: number;
  min_puan: number;
  std_sapma_puan: number;
  basari_yuzdesi: number;
  basari_esik: number;
  puan_turleri: {
    SAY: { ortalama: number; max: number; min: number; std_sapma: number };
    EA: { ortalama: number; max: number; min: number; std_sapma: number };
    SOZ: { ortalama: number; max: number; min: number; std_sapma: number };
  } | null;
  linked_tyt_exam: { id: number; name: string } | null;
  trend: AnalysisTrend | null;
  sessions: { id: number; original_filename: string; total_rows: number; created_at: string }[];
  message?: string;
}

export interface DistributionRange {
  label: string;
  min: number;
  max: number;
  count: number;
}

export interface AnalysisSectionItem {
  section_id: number;
  section_name: string;
  question_count: number;
  is_sub_section: boolean;
  parent_id: number | null;
  student_count: number;
  ortalama_net: number;
  ortalama_dogru: number;
  ortalama_yanlis: number;
  ortalama_bos: number;
  bos_orani: number;
  max_net: number;
  min_net: number;
  std_sapma: number;
  medyan_net: number;
  dagilim: DistributionRange[];
}

export interface KarneWaStatus {
  status: string;
  at?: string | null;
  failed_reason?: string;
  total?: number;
  read?: number;
  delivered?: number;
  failed?: number;
}

export interface StudentAnalysis {
  answer_id: number;
  student_id: number | null;
  student_name: string;
  profil_foto?: string | null;
  raw_student_id: string;
  booklet?: string;
  sinif: string;
  has_class?: boolean;
  has_kutuphane?: boolean;
  has_deneme?: boolean;
  alan?: string | null;  // SAYISAL | SOZEL | ESIT_AGIRLIK | null
  toplam_net: number;
  alan_net?: number;
  net_etiket?: string;
  prev_net_diff?: number | null;
  prev_exam_name?: string | null;
  karne_wa_status?: KarneWaStatus | null;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  puan: number;
  ham_puan: number;
  puan_turleri: {
    SAY: { puan: number; ham_puan: number; ayt_net: number; tyt_net: number; tahmini_siralama?: number | null; yuzdelik_dilim?: number | null; kurum_ici_sira?: number };
    EA: { puan: number; ham_puan: number; ayt_net: number; tyt_net: number; tahmini_siralama?: number | null; yuzdelik_dilim?: number | null; kurum_ici_sira?: number };
    SOZ: { puan: number; ham_puan: number; ayt_net: number; tyt_net: number; tahmini_siralama?: number | null; yuzdelik_dilim?: number | null; kurum_ici_sira?: number };
  } | null;
  tahmini_siralama: number | null;
  yuzdelik_dilim: number | null;
  kurum_ici_yuzdelik: number;
  kurum_ici_sira: number;
  toplam_ogrenci: number;
  section_details: {
    section_id: number;
    section_name: string;
    correct: number;
    wrong: number;
    empty: number;
    net: number;
    question_count: number;
  }[];
  strong_areas: { name: string; net: number; basari?: number; diff_kurum?: number }[];
  weak_areas: { name: string; net: number; basari?: number; diff_kurum?: number }[];
  net_trend?: { exam_id: number; exam_name: string; exam_date: string | null; toplam_net: number }[];
}

export interface StudentDetailSectionItem {
  section_id: number;
  section_name: string;
  is_sub_section: boolean;
  parent_id: number | null;
  correct: number;
  wrong: number;
  empty: number;
  net: number;
  question_count: number;
  verimlilik: number;
  kurum_avg_net: number;
  sinif_avg_net: number;
  kurum_verimlilik: number;
  sinif_verimlilik: number;
  diff_kurum: number;
  diff_sinif: number;
  bos_potansiyel: number;
  hata_orani: number;
  source?: 'ayt' | 'tyt';
  alana_dahil?: boolean;
}

export interface StudentDetailArea {
  name: string;
  net: number;
  basari?: number;
  diff_kurum?: number;
}

export interface StudentDetailResponse {
  answer_id: number;
  student_id: number | null;
  student_name: string;
  profil_foto?: string | null;
  raw_student_id: string;
  sinif: string;
  has_class?: boolean;
  has_kutuphane?: boolean;
  has_deneme?: boolean;
  sinif_meta_label?: string;
  alan?: string | null;
  sinif_student_count: number;
  sinif_rank: number;
  toplam_net: number;
  alan_net?: number;
  net_etiket?: string;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  total_questions: number;
  alan_soru?: number;
  puan: number;
  ham_puan: number;
  puan_turleri: {
    SAY: { puan: number; ham_puan: number; ayt_net: number; tyt_net: number; tahmini_siralama?: number | null; yuzdelik_dilim?: number | null; kurum_ici_sira?: number; net_kurum_ici_sira?: number; sinif_ici_sira?: number };
    EA: { puan: number; ham_puan: number; ayt_net: number; tyt_net: number; tahmini_siralama?: number | null; yuzdelik_dilim?: number | null; kurum_ici_sira?: number; net_kurum_ici_sira?: number; sinif_ici_sira?: number };
    SOZ: { puan: number; ham_puan: number; ayt_net: number; tyt_net: number; tahmini_siralama?: number | null; yuzdelik_dilim?: number | null; kurum_ici_sira?: number; net_kurum_ici_sira?: number; sinif_ici_sira?: number };
  } | null;
  alan_puan_turu?: 'SAY' | 'EA' | 'SOZ' | null;
  linked_tyt_exam_name?: string | null;
  tyt_siralama?: {
    net?: number | null;
    puan: number;
    kurum_ici_sira: number;
    sinif_ici_sira: number;
    tahmini_siralama: number | null;
    toplam_ogrenci: number;
  } | null;
  tahmini_siralama: number | null;
  yuzdelik_dilim: number | null;
  kurum_ici_yuzdelik: number;
  kurum_ici_sira: number;
  toplam_ogrenci: number;
  kurum_avg_net: number;
  sinif_avg_net: number;
  section_details: StudentDetailSectionItem[];
  strong_areas: StudentDetailArea[];
  weak_areas: StudentDetailArea[];
  net_trend: { exam_id: number; exam_name: string; exam_date: string | null; toplam_net: number; section_nets: Record<string, number> }[];
  net_history?: { exam_id: number; exam_name: string; exam_date: string | null; toplam_net: number; is_current: boolean }[];
  karne_insights?: {
    comment: string[];
    focus: { title: string; note: string; items: { name: string; detail: string }[] };
    unbanded_questions: number;
    hidden_section_ids: number[];
    hidden_grid_ids: number[];
  };
  dogruluk_orani: number;
  toplam_bos_potansiyel: number;
  referans_yil: number;
  exam_name?: string;
  exam_type?: string;
  exam_type_label?: string;
  kurum_ad?: string;
  sube_ad?: string;
  session_name?: string;
  session_date?: string | null;
  session_start_time?: string | null;
  session_end_time?: string | null;
  kurum_avg_puan?: number;
  puan_turleri_avgs?: Record<string, number>;
  answer_grids?: {
    section_id: number;
    section_name: string;
    questions: { q: number; n?: number; given: string; correct: string; result: string }[];
  }[];
  topic_blocks?: {
    heading: string;
    tables: {
      title: string;
      rows: {
        name: string;
        topic?: string;
        outcome?: string;
        soru: number;
        dogru: number;
        yanlis: number;
        bos: number;
        basari: number;
      }[];
    }[];
  }[];
  difficulty?: {
    participant_count: number;
    note: string;
    bands: {
      key: 'kolay' | 'orta' | 'zor';
      label: string;
      scope?: '' | 'alan';
      soru: number;
      dogru: number;
      yanlis: number;
      bos: number;
    }[];
  } | null;
}

export interface ClassAnalysis {
  sinif_id: number;
  sinif_name: string;
  student_count: number;
  ortalama_net: number;
  max_net: number;
  min_net: number;
  medyan_net: number;
  std_sapma: number;
  basari_yuzdesi: number;
  section_avgs: Record<string, number>;
}

export interface RankingSectionInfo {
  id: number;
  name: string;
  is_sub_section: boolean;
  parent_id: number | null;
  question_count: number;
}

export interface RankingPuanTuruInfo {
  puan: number;
  ayt_net?: number;
  tahmini_siralama: number | null;
  yuzdelik_dilim: number | null;
  kurum_ici_sira?: number;
}

export interface RankingItem {
  answer_id: number;
  student_id: number | null;
  student_name: string;
  raw_student_id: string;
  toplam_net: number;
  alan_net?: number;
  net_etiket?: string;
  puan: number;
  puan_turleri: Record<string, RankingPuanTuruInfo> | null;
  tahmini_siralama: number | null;
  yuzdelik_dilim: number | null;
  kurum_ici_sira: number;
  toplam_ogrenci: number;
  kurum_ici_yuzdelik: number;
  section_nets: Record<string, { net: number; correct: number; wrong: number; empty: number }>;
  sinif?: string;
  alan?: string | null;  // SAYISAL | SOZEL | ESIT_AGIRLIK | null
}

export interface QuestionAnalysis {
  question_number: number;
  correct_answer: string;
  is_cancelled: boolean;
  section_id: number;
  section_name: string;
  outcome_id: number | null;
  outcome_code: string;
  outcome_text: string;
  correct_pct: number;
  wrong_pct: number;
  empty_pct: number;
  /** Bu soruya sayılan öğrenci; seçmeli bölümde yalnız çözenler. */
  answered_count?: number;
  /** Çözen yoksa boş. */
  difficulty: 'Kolay' | 'Orta' | 'Zor' | '';
  /** Örneklem < 4 veya iptal soruda null. */
  discrimination: number | null;
  top_group_pct?: number | null;
  bottom_group_pct?: number | null;
  choices: Record<string, number>;
  top_distractor: string | null;
  top_distractor_pct: number;
}

export interface StrategyItem {
  type: 'warning' | 'info' | 'success';
  icon: string;
  title: string;
  message: string;
  priority: number;
}

export interface ComparisonItem {
  exam_id: number;
  exam_name: string;
  exam_date: string | null;
  is_current: boolean;
  katilim: number;
  ortalama_net: number;
  max_net: number;
  min_net: number;
  section_avgs: Record<string, number>;
}

// ── Öğrenci Sınav Sekmesi Tipleri ────────────────────────────────────────────

export interface StudentExamSectionDetail {
  section_id: number;
  section_name: string;
  correct: number;
  wrong: number;
  empty: number;
  net: number;
  question_count: number;
  is_sub_section: boolean;
  parent_section_id?: number | null;
  alana_dahil?: boolean;
}

export interface StudentExamResult {
  scores_loaded?: boolean;
  all_tests_net?: number;
  alan?: string | null;
  alan_puan_turu?: string | null;
  referans_yil?: number;
  egitim_yili_id?: number;
  total_questions?: number;
  answer_id?: number;
  exam_id: number;
  exam_name: string;
  exam_type: string;
  exam_type_display: string;
  exam_date: string | null;
  status: string;
  total_correct: number;
  total_wrong: number;
  total_empty: number;
  total_net: number;
  puan: number | null;
  ham_puan: number | null;
  puan_turleri?: StudentDetailResponse['puan_turleri'];
  tahmini_siralama: number | null;
  yuzdelik_dilim: number | null;
  kurum_ici_sira: number;
  toplam_ogrenci: number;
  section_details: StudentExamSectionDetail[];
}

export interface StudentExamKPI {
  toplam_sinav: number;
  ortalama_net: number;
  max_net: number;
  min_net: number;
  ortalama_puan: number;
  max_puan: number;
  min_puan: number;
  son_sinav_net: number;
  son_sinav_puan: number;
  net_degisim: number | null;
  puan_degisim: number | null;
  en_iyi_ders: string | null;
  en_zayif_ders: string | null;
}

export interface StudentExamTrend {
  exam_id: number;
  exam_name: string;
  exam_date: string | null;
  toplam_net: number;
  puan: number;
  section_nets: Record<string, number>;
}

export interface StudentExamResponse {
  scores_loaded?: boolean;
  student_name: string;
  alan?: string | null;
  exams: StudentExamResult[];
  kpi: StudentExamKPI | null;
  net_trend: StudentExamTrend[];
}

export type DevelopmentWindow = '1' | '3' | '5' | '10' | 'all' | 'custom';
export type DevelopmentTypeGroup = 'TYT' | 'TYT_11' | 'AYT' | 'AYT_11' | 'LGS' | 'LGS_7' | 'manuel';
export type DevelopmentStatus =
  | 'insufficient_data'
  | 'improving'
  | 'strongly_improving'
  | 'declining'
  | 'strongly_declining'
  | 'stable'
  | 'yeni_olculdu';

export interface DevelopmentExam {
  exam_id: number;
  name: string;
  date: string | null;
  exam_type: string;
  booklet?: string;
}

export interface DevelopmentSeriesPoint {
  exam_id: number;
  exam_name: string;
  exam_date: string | null;
  net: number;
  correct: number;
  wrong: number;
  empty: number;
  question_count: number;
  performance_rate: number;
}

export interface DevelopmentOutcomeSeriesPoint {
  exam_id: number;
  exam_name: string;
  exam_date: string | null;
  question_count: number;
  correct: number;
  wrong: number;
  empty: number;
  mastery_rate: number;
  accuracy_rate: number | null;
}

export interface DevelopmentOutcome {
  parent_outcome_name?: string;
  subject_id?: number | null;
  topic_id?: number | null;
  outcome_id?: number | null;
  sub_outcome_id?: number | null;
  name: string;
  subject: string;
  topic: string;
  question_count: number;
  correct: number;
  wrong: number;
  empty: number;
  mastery_rate: number | null;
  accuracy_rate: number | null;
  data_confidence: 'insufficient' | 'low' | 'medium' | 'high';
  development_status: DevelopmentStatus;
  is_volatile: boolean;
  period_change: number | null;
  period_status: string | null;
  first_last_change: number | null;
  change_label: string | null;
  series: DevelopmentOutcomeSeriesPoint[];
  narrative: string;
  priority_score: number | null;
  priority_level: 'critical' | 'high' | 'medium' | 'low' | null;
}

export interface DevelopmentSubject {
  incomplete_breakdown?: boolean;
  score_included?: boolean;
  name: string;
  exam_count: number;
  average_net: number | null;
  first_net: number | null;
  last_net: number | null;
  net_change: number | null;
  average_performance_rate: number | null;
  first_performance_rate: number | null;
  last_performance_rate: number | null;
  performance_level: 'very_high' | 'high' | 'medium' | 'needs_work' | 'low' | null;
  development_status: DevelopmentStatus;
  is_volatile: boolean;
  confidence: number;
  rates: {
    first_last_change: number | null;
    first_last_label: string | null;
    period_change: number | null;
    period_label: string | null;
    slope: number | null;
    slope_label: string | null;
    volatility: number | null;
    volatility_label: string | null;
  };
  series: DevelopmentSeriesPoint[];
  strong_areas: { name: string; topic: string; mastery_rate: number; question_count: number }[];
  growth_areas: { name: string; topic: string; mastery_rate: number; question_count: number }[];
  topics: {
    name: string;
    question_count: number;
    correct: number;
    wrong: number;
    empty: number;
    mastery_rate: number | null;
    outcomes: {
      name: string;
      question_count: number;
      correct: number;
      wrong: number;
      empty: number;
      mastery_rate: number | null;
      accuracy_rate: number | null;
      development_status: DevelopmentStatus;
      data_confidence: string;
    }[];
  }[];
  outcomes: DevelopmentOutcome[];
  narrative: string;
}

export interface DevelopmentPriority {
  outcome: string;
  subject: string;
  topic: string;
  priority_score: number;
  priority_level: 'critical' | 'high' | 'medium' | 'low';
  mastery_rate: number | null;
  question_count: number;
  correct?: number;
  exam_count?: number;
  development_status: DevelopmentStatus;
  narrative: string;
}

export interface DevelopmentResponse {
  agenda?: StudyAgenda;
  student_name: string;
  filters: {
    exam_type_group: DevelopmentTypeGroup | null;
    alan?: string | null;
    exam_types: string[];
    window: string;
    exam_ids: number[];
    date_from: string | null;
    date_to: string | null;
  };
  exam_count: number;
  exams: DevelopmentExam[];
  summary: {
    improving: number;
    stable: number;
    declining: number;
    insufficient: number;
    top_improving: string | null;
    top_declining: string | null;
    most_stable: string | null;
    most_volatile: string | null;
    narratives: string[];
  };
  subjects: DevelopmentSubject[];
  priorities: DevelopmentPriority[];
}

export type KatsayiKind = 'TYT' | 'TYT_11' | 'AYT_SAY' | 'AYT_EA' | 'AYT_SOZ' | 'LGS' | 'LGS_7';

export interface KatsayiSeti {
  kind: KatsayiKind;
  kind_display: string;
  coefficients: Record<string, number>;
  is_published: boolean;
}

export interface PuanYilSeti {
  year: number;
  is_published: boolean;
  sets: Record<KatsayiKind, KatsayiSeti>;
}

export interface PuanAyarlari {
  default_puan_yili: number;
  managed_years: number[];
  years: PuanYilSeti[];
}

export interface OptikFormAlani {
  id?: number;
  kod: string;
  etiket: string;
  tur: 'metin' | 'balon';
  x_mm: number;
  y_mm: number;
  genislik_mm: number;
  yukseklik_mm: number;
  punto: number;
  sablon: string;
  karakter_kumesi: string;
  sutun_sayisi: number;
  aktif: boolean;
  sira: number;
}

export interface OptikFormOzet {
  id: number;
  ad: string;
  preset_kod: string;
  pdf_adi: string;
  aktif: boolean;
  alan_sayisi: number;
  sayfa_genislik_mm: number;
  sayfa_yukseklik_mm: number;
  sol_bas_mm: number;
  ust_bas_mm: number;
  sol_pay_mm: number;
  sag_pay_mm: number;
  ust_pay_mm: number;
  alt_pay_mm: number;
  balon_cap_mm: number;
}

export interface OptikFormDetay extends OptikFormOzet {
  alanlar: OptikFormAlani[];
}


export interface StudyRecommendation {
  key: string; revision: string; kind: 'current' | 'recurring' | 'recheck' | 'academic';
  subject_id?: number | null; topic_id?: number | null; outcome_id?: number | null; sub_outcome_id?: number | null;
  subject: string; topic: string; name: string; reason: string;
  exam_id: number; answer_id: number; exam_name: string; exam_date: string | null;
  correct: number; wrong: number; empty: number; question_count: number;
  gain: number | null; mastery_rate: number | null; confidence: string;
  exam_count: number; missed_exam_count: number;
  questions: {n: number; result: string; item_id: number}[];
  evidence: DevelopmentOutcomeSeriesPoint[];
  status: string; note: string; assignment_id: number | null; stale: boolean;
  assignment_active?: boolean; assignment_status?: string;
}
export interface StudyAgenda {
  items: StudyRecommendation[]; source_exam_id: number; source_answer_id: number;
  mapped_questions: number; total_questions: number; empty_reason: string | null;
  followups?: {id: number; name: string; subject: string; assignment_id: number | null; status: string; before: string; after: string | null}[];
}

export type DualDatPart = 'verbal' | 'numeric';

export interface DualDatMapping {
  field_mappings: FieldMapping[];
  first_line_is_header: boolean;
}

export interface DualDatOverride {
  student_id?: number;
  booklet?: 'A' | 'B' | 'C' | 'D';
  excluded?: boolean;
}

export interface DualDatSettings extends Record<DualDatPart, DualDatMapping> {
  overrides: Record<DualDatPart, Record<string, DualDatOverride>>;
}

export interface DualDatUpload {
  session: DATSessionItem;
  files: Record<DualDatPart, {
    lines: string[];
    total_rows: number;
    sections: { id: number; name: string; width: number }[];
  }>;
  settings: Partial<DualDatSettings>;
  has_booklet_reference: boolean;
}

export interface DualDatPreviewRow {
  row: number;
  name: string;
  school_no: string;
  booklet: string;
  student_id: number | null;
  student_name: string;
  unregistered?: boolean;
  source_booklet: string;
  automatic_student_id: number | null;
  excluded: boolean;
  issue: string | null;
}

export interface DualDatPreview {
  rows: Record<DualDatPart, DualDatPreviewRow[]>;
  pair_count: number;
  unresolved_count: number;
  students: { id: number; name: string; school_no: string; class_name: string }[];
  preview_token: string | null;
  scoring_error: string | null;
}
