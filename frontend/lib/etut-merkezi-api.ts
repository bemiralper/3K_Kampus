/**
 * Etüt Merkezi v2 — backend sözleşmesiyle birebir tipli API istemcisi.
 * Tüm mutasyon ve POST export çağrıları CSRF korumalıdır.
 */
import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  ensureCsrfCookie,
  getContextHeaders,
  getCsrfToken,
  resolveApiUrl,
  type ApiResponse,
} from './api';
import { dedupeAsync } from './dedupe-fetch';

const BASE = '/api/etut-merkezi';

export type HallStatus = 'ACTIVE' | 'MAINTENANCE' | 'INACTIVE';
export type SeatStatus = 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'MAINTENANCE';
export type SeatType = 'STANDARD' | 'PREMIUM' | 'ACCESSIBLE';
export type LockerSize = 'SMALL' | 'MEDIUM' | 'LARGE' | 'STANDARD';
export type LockerLockType = 'KEY' | 'COMBINATION' | 'ELECTRONIC';
export type LockerStatus = 'AVAILABLE' | 'ASSIGNED' | 'MAINTENANCE' | 'OUT_OF_SERVICE';
export type KeyStatus = 'PENDING' | 'GIVEN' | 'RETURNED';
export type AssignmentType = 'PERMANENT' | 'TEMPORARY' | 'TRIAL' | 'GUEST';
export type AttendanceStatus = 'PRESENT' | 'LATE' | 'ABSENT' | 'EXCUSED' | 'NOT_AT_DESK';
export type SessionStatus = 'OPEN' | 'CLOSED' | 'CANCELLED';
export type RepeatMode = 'RANGE' | 'WEEKLY';

export const HALL_STATUS_LABELS: Record<HallStatus, string> = {
  ACTIVE: 'Aktif',
  MAINTENANCE: 'Bakımda',
  INACTIVE: 'Pasif',
};

export const SEAT_TYPE_LABELS: Record<SeatType, string> = {
  STANDARD: 'Standart',
  PREMIUM: 'Premium',
  ACCESSIBLE: 'Engelli Erişimli',
};

export const LOCKER_SIZE_LABELS: Record<LockerSize, string> = {
  SMALL: 'Küçük',
  MEDIUM: 'Orta',
  LARGE: 'Büyük',
  STANDARD: 'Standart',
};

export const LOCK_TYPE_LABELS: Record<LockerLockType, string> = {
  KEY: 'Anahtar',
  COMBINATION: 'Şifre',
  ELECTRONIC: 'Elektronik',
};

export const LOCKER_STATUS_LABELS: Record<LockerStatus, string> = {
  AVAILABLE: 'Müsait',
  ASSIGNED: 'Atanmış',
  MAINTENANCE: 'Bakımda',
  OUT_OF_SERVICE: 'Hizmet Dışı',
};

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Var',
  LATE: 'Geç',
  ABSENT: 'Gelmedi',
  EXCUSED: 'İzinli',
  NOT_AT_DESK: 'Masada Değil',
};

export const KEY_STATUS_LABELS: Record<KeyStatus, string> = {
  PENDING: 'Bekliyor',
  GIVEN: 'Teslim Edildi',
  RETURNED: 'İade Alındı',
};

/** Europe/Istanbul bugünün ISO tarihi (YYYY-MM-DD). */
export function todayIstanbulIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function formatTimeTr(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('tr-TR', {
    timeZone: 'Europe/Istanbul',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface EtutHall {
  id: string;
  ad: string;
  kod: string;
  aciklama: string;
  kapasite: number;
  durum: HallStatus;
  durum_label: string;
  kurallar: string;
  max_gecici_sure_saat: number;
  toplam_masa: number;
  aktif_masa: number;
  dolu_masa: number;
  bos_masa: number;
  gecici_masa: number;
  doluluk_orani: number;
  aktif_oturum_sayisi: number;
}

export interface EtutOverview {
  tarih: string;
  role: { is_admin: boolean; is_coach: boolean };
  summary: {
    toplam_salon: number;
    aktif_salon: number;
    toplam_masa: number;
    dolu_masa: number;
    masa_doluluk_orani: number;
    toplam_dolap: number;
    dolu_dolap: number;
    musait_dolap: number;
    aktif_oturum: number;
    gecici_oturma: number;
  };
  halls: EtutHall[];
}

export interface EtutSeat {
  id: string;
  hall_id: string;
  masa_no: string;
  etiket: string;
  bolge: string;
  sira: number;
  durum: SeatStatus;
  durum_label: string;
  aktif_atama: {
    id: string;
    ogrenci_id: number;
    ogrenci_adi: string;
    atama_tipi: AssignmentType;
    atama_tipi_label: string;
    baslangic_tarihi: string;
  } | null;
}

export interface EtutLocker {
  id: string;
  blok: string;
  dolap_no: string;
  boyut: LockerSize;
  boyut_label: string;
  kilit_tipi: LockerLockType;
  kilit_tipi_label: string;
  durum: LockerStatus;
  durum_label: string;
  notlar: string;
  aktif_atama: {
    id: string;
    ogrenci_id: number;
    ogrenci_adi: string;
    has_photo?: boolean;
    fotograf?: string;
    is_my_student?: boolean;
    can_view_360?: boolean;
    anahtar_durumu: KeyStatus;
    anahtar_durumu_label: string;
    anahtar_no?: string;
    depozit_odendi?: number;
    depozit_iade_edildi?: boolean;
    anahtar_son_islem_at: string | null;
  } | null;
}

export interface EtutStudentResourceRow {
  ogrenci_id: number;
  ad_soyad: string;
  sinif_id: number | null;
  has_photo: boolean;
  fotograf: string;
  is_my_student?: boolean;
  can_view_360?: boolean;
  seat: {
    assignment_id: string;
    hall_id: string;
    hall_adi: string;
    masa_no: string;
    atama_tipi: AssignmentType;
    atama_tipi_label: string;
  } | null;
  temp_seating: {
    id: string;
    hall_adi: string;
    masa_no: string;
    beklenen_bitis_zamani: string;
    sebep: string;
  } | null;
  locker: {
    assignment_id: string;
    locker_id: string;
    dolap_no: string;
    blok: string;
    anahtar_durumu: KeyStatus;
    anahtar_durumu_label: string;
    anahtar_son_islem_at: string | null;
  } | null;
}

export interface EtutStudentResourcesResponse {
  page: number;
  page_size: number;
  total: number;
  counts: {
    all: number;
    has_seat: number;
    no_seat: number;
    has_locker: number;
    pending_key: number;
    temp: number;
  };
  items: EtutStudentResourceRow[];
}

export interface EtutAttendanceSession {
  id: string;
  hall_id: string;
  hall_adi: string;
  tarih: string;
  tip: 'PERIOD' | 'LESSON';
  tip_label: string;
  periyot_kodu: string;
  baslik: string;
  baslangic_saati: string | null;
  bitis_saati: string | null;
  durum: SessionStatus;
  durum_label: string;
  counts: Record<AttendanceStatus, number>;
}

export interface EtutAttendanceRecord {
  id: string;
  session_id: string;
  ogrenci_id: number;
  ogrenci_adi: string;
  has_photo: boolean;
  fotograf: string;
  durum: AttendanceStatus;
  durum_label: string;
  giris_saati: string | null;
  cikis_saati: string | null;
  notlar: string;
}

export interface EtutScheduleSlot {
  kod: string;
  ad: string;
  baslangic: string;
  bitis: string;
  dersler?: Array<{ ders_no: number; baslangic: string; bitis: string }>;
}

export interface EtutSchedule {
  id: string;
  ad: string;
  haftalik_plan: Record<string, EtutScheduleSlot[]>;
  aktif_mi: boolean;
  updated_at: string | null;
}

export interface EtutScheduleTemplate {
  id: string;
  ad: string;
  aciklama: string;
  haftalik_plan: Record<string, EtutScheduleSlot[]>;
}

export interface EtutExemption {
  id: string;
  ogrenci_id: number;
  ogrenci_adi: string;
  tekrar_modu: RepeatMode;
  tekrar_modu_label: string;
  gunler: number[];
  periyotlar: string[];
  baslangic_tarihi: string;
  bitis_tarihi: string | null;
  suresiz: boolean;
  sebep: string;
  notlar: string;
  aktif_mi: boolean;
}

export interface EtutAnalytics {
  baslangic: string;
  bitis: string;
  kpi: {
    ortalama_doluluk: number;
    katilim_orani: number;
    gecici_oturma_sayisi: number;
    gecici_oturma_ort_dk: number;
    izinli_orani: number;
    toplam_masa?: number;
    dolu_masa?: number;
    bos_masa?: number;
    bakim_masa?: number;
    toplam_dolap: number;
    atanmis_dolap: number;
    bos_dolap?: number;
    anahtar_teslim?: number;
    anahtar_bekleyen?: number;
    aktif_izinli_ogrenci?: number;
  };
  dolap_dagilim?: {
    assigned: number;
    available: number;
    maintenance: number;
    out_of_service: number;
    key_given: number;
    key_pending: number;
  };
  dagilim: Record<AttendanceStatus, number>;
  trend: Array<{ tarih: string; katilim_orani: number; toplam_kayit: number }>;
  en_yogun_saatler: Array<{ gun: number; saat: string; yogunluk: number }>;
  salon_karsilastirma: Array<{
    id: string;
    ad: string;
    kod: string;
    durum: HallStatus;
    durum_label: string;
    toplam_masa: number;
    aktif_masa?: number;
    dolu_masa: number;
    bos_masa?: number;
    bakim_masa?: number;
    doluluk_orani: number;
    katilim_orani: number;
    toplam_dolap: number;
    atanmis_dolap: number;
  }>;
}

function buildQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== '') {
      qs.set(k, String(v));
    }
  });
  const s = qs.toString();
  return s ? `?${s}` : '';
}

export const fetchEtutOverview = (tarih?: string): Promise<ApiResponse<EtutOverview>> =>
  apiGet(`${BASE}/overview/${buildQuery({ tarih })}`);

export const fetchEtutHalls = (params?: { search?: string; durum?: string }): Promise<ApiResponse<EtutHall[]>> =>
  apiGet(`${BASE}/halls/${buildQuery(params || {})}`);

export const createEtutHall = (payload: {
  ad: string;
  kod: string;
  kapasite: number;
  aciklama?: string;
  durum?: HallStatus;
  kurallar?: string;
}): Promise<ApiResponse<EtutHall>> => apiPost(`${BASE}/halls/`, payload);

export const patchEtutHall = (hallId: string, payload: Partial<EtutHall>): Promise<ApiResponse<EtutHall>> =>
  apiPatch(`${BASE}/halls/${hallId}/`, payload);

export const deleteEtutHall = (hallId: string): Promise<ApiResponse<{ deleted: boolean }>> =>
  apiDelete(`${BASE}/halls/${hallId}/`);

export const fetchEtutSeats = (hallId: string, durum?: string): Promise<ApiResponse<EtutSeat[]>> =>
  apiGet(`${BASE}/halls/${hallId}/seats/${buildQuery({ durum })}`);

export const bulkCreateEtutSeats = (
  hallId: string,
  payload: { prefix: string; start: number; count: number; bolge?: string },
): Promise<ApiResponse<{ created_count: number; skipped_count: number }>> =>
  apiPost(`${BASE}/halls/${hallId}/seats/bulk/`, payload);

export const patchEtutSeat = (
  hallId: string,
  seatId: string,
  payload: Partial<{
    durum: SeatStatus;
    etiket: string;
    bolge: string;
    masa_tipi: SeatType;
    priz_var_mi: boolean;
    lamba_var_mi: boolean;
    sira: number;
  }>,
): Promise<ApiResponse<EtutSeat>> =>
  apiPatch(`${BASE}/halls/${hallId}/seats/${seatId}/`, payload);

export const deleteEtutSeat = (
  hallId: string,
  seatId: string,
): Promise<ApiResponse<{ deleted: boolean }>> =>
  apiDelete(`${BASE}/halls/${hallId}/seats/${seatId}/`);

export const fetchEtutLockers = (params?: {
  search?: string;
  durum?: string;
  boyut?: string;
  kilit_tipi?: string;
}): Promise<ApiResponse<EtutLocker[]>> => apiGet(`${BASE}/lockers/${buildQuery(params || {})}`);

export const createEtutLocker = (payload: {
  blok: string;
  dolap_no: string;
  boyut: LockerSize;
  kilit_tipi: LockerLockType;
  durum: LockerStatus;
  notlar?: string;
}): Promise<ApiResponse<EtutLocker>> => apiPost(`${BASE}/lockers/`, payload);

export const bulkCreateEtutLockers = (payload: {
  blok: string;
  prefix: string;
  start: number;
  count: number;
  boyut: LockerSize;
  kilit_tipi: LockerLockType;
  durum: LockerStatus;
  notlar?: string;
}): Promise<ApiResponse<{ created_count: number; skipped_count: number; skipped_numbers: string[] }>> =>
  apiPost(`${BASE}/lockers/bulk/`, payload);

export const patchEtutLocker = (lockerId: string, payload: Partial<EtutLocker>): Promise<ApiResponse<EtutLocker>> =>
  apiPatch(`${BASE}/lockers/${lockerId}/`, payload);

export const deleteEtutLocker = (lockerId: string): Promise<ApiResponse<{ deleted: boolean }>> =>
  apiDelete(`${BASE}/lockers/${lockerId}/`);

export const fetchEtutStudentResources = (params: {
  page?: number;
  page_size?: number;
  search?: string;
  filter?: string;
  fotosuz?: boolean;
  hizmet?: string;
  ogrenci_id?: string | number;
}): Promise<ApiResponse<EtutStudentResourcesResponse>> =>
  apiGet(`${BASE}/student-resources/${buildQuery(params)}`);

export const assignEtutSeat = (payload: {
  ogrenci_id: number;
  hall_id: string;
  seat_id: string;
  atama_tipi: AssignmentType;
  baslangic_tarihi?: string;
  bitis_tarihi?: string | null;
  notlar?: string;
}): Promise<ApiResponse<{ id: string }>> => apiPost(`${BASE}/assignments/seats/`, payload);

export const endEtutSeatAssignment = (id: string, sebep?: string): Promise<ApiResponse<{ ended: boolean }>> =>
  apiPost(`${BASE}/assignments/seats/${id}/end/`, { sebep: sebep || '' });

export const assignEtutLocker = (payload: {
  ogrenci_id: number;
  locker_id: string;
  atama_tipi: AssignmentType;
  anahtar_durumu: KeyStatus;
  baslangic_tarihi?: string;
  notlar?: string;
}): Promise<ApiResponse<{ id: string }>> => apiPost(`${BASE}/assignments/lockers/`, payload);

export const endEtutLockerAssignment = (
  id: string,
  opts?: string | { sebep?: string; anahtar_iade_alindi?: boolean; depozit_iade_edildi?: boolean },
): Promise<ApiResponse<{ ended: boolean; warnings: string[] }>> => {
  const payload =
    typeof opts === 'string'
      ? { sebep: opts }
      : {
          sebep: opts?.sebep || '',
          anahtar_iade_alindi: Boolean(opts?.anahtar_iade_alindi),
          depozit_iade_edildi: Boolean(opts?.depozit_iade_edildi),
        };
  return apiPost(`${BASE}/assignments/lockers/${id}/end/`, payload);
};

export const toggleEtutLockerKey = (
  id: string,
  anahtar_durumu: KeyStatus,
): Promise<ApiResponse<{ id: string; anahtar_durumu: KeyStatus; anahtar_durumu_label: string; anahtar_son_islem_at: string | null }>> =>
  apiPatch(`${BASE}/assignments/lockers/${id}/key/`, { anahtar_durumu });

export const createEtutTempSeating = (payload: {
  ogrenci_id: number;
  hall_id: string;
  seat_id: string;
  sebep?: string;
  beklenen_bitis_zamani?: string;
}): Promise<ApiResponse<{ id: string }>> => apiPost(`${BASE}/temp-seatings/`, payload);

export const endEtutTempSeating = (id: string): Promise<ApiResponse<{ ended: boolean }>> =>
  apiPost(`${BASE}/temp-seatings/${id}/end/`, {});

export const fetchEtutSessions = (params: {
  hall_id?: string;
  tarih?: string;
  durum?: string;
}): Promise<ApiResponse<EtutAttendanceSession[]>> => apiGet(`${BASE}/attendance/sessions/${buildQuery(params)}`);

export const openEtutSession = (payload: {
  hall_id: string;
  tarih: string;
  periyot_kodu: string;
  baslik: string;
  baslangic_saati?: string;
  bitis_saati?: string;
}): Promise<ApiResponse<EtutAttendanceSession>> => apiPost(`${BASE}/attendance/sessions/`, payload);

export const fetchEtutSessionDetail = (
  sessionId: string,
): Promise<ApiResponse<{ session: EtutAttendanceSession; records: EtutAttendanceRecord[] }>> =>
  apiGet(`${BASE}/attendance/sessions/${sessionId}/`);

export const saveEtutAttendanceRecords = (
  sessionId: string,
  records: Array<Partial<EtutAttendanceRecord> & { ogrenci_id: number }>,
): Promise<ApiResponse<EtutAttendanceRecord[]>> =>
  apiPatch(`${BASE}/attendance/sessions/${sessionId}/records/`, { records });

export const updateEtutSessionStatus = (
  sessionId: string,
  durum: SessionStatus,
): Promise<ApiResponse<EtutAttendanceSession>> =>
  apiPatch(`${BASE}/attendance/sessions/${sessionId}/status/`, { durum });

export const fetchEtutSchedules = (opts?: { include_all?: boolean }): Promise<ApiResponse<EtutSchedule[]>> =>
  apiGet(`${BASE}/schedules/${buildQuery(opts?.include_all ? { include_all: 1 } : {})}`);

export const createEtutSchedule = (payload: {
  ad: string;
  haftalik_plan: Record<string, EtutScheduleSlot[]>;
  activate?: boolean;
}): Promise<ApiResponse<EtutSchedule>> => apiPost(`${BASE}/schedules/`, payload);

export const deleteEtutSchedule = (id: string): Promise<ApiResponse<{ deleted: boolean }>> =>
  apiDelete(`${BASE}/schedules/${id}/`);

export const patchEtutSchedule = (
  id: string,
  payload: Partial<{ ad: string; haftalik_plan: Record<string, EtutScheduleSlot[]>; aktif_mi: boolean }>,
): Promise<ApiResponse<EtutSchedule>> => apiPatch(`${BASE}/schedules/${id}/`, payload);

export const fetchEtutScheduleTemplates = (): Promise<ApiResponse<EtutScheduleTemplate[]>> =>
  apiGet(`${BASE}/schedule-templates/`);

export const fetchEtutExemptions = (ogrenci_id?: number): Promise<ApiResponse<EtutExemption[]>> =>
  apiGet(`${BASE}/exemptions/${buildQuery({ ogrenci_id })}`);

export const createEtutExemption = (payload: {
  ogrenci_id: number;
  tekrar_modu: RepeatMode;
  gunler: number[];
  periyotlar: string[];
  baslangic_tarihi: string;
  bitis_tarihi: string | null;
  suresiz: boolean;
  sebep: string;
  notlar?: string;
}): Promise<ApiResponse<EtutExemption>> => apiPost(`${BASE}/exemptions/`, payload);

export const deleteEtutExemption = (id: string): Promise<ApiResponse<{ deleted: boolean }>> =>
  apiDelete(`${BASE}/exemptions/${id}/`);

export const fetchEtutAnalytics = (params: {
  baslangic: string;
  bitis: string;
  hall_id?: string;
}): Promise<ApiResponse<EtutAnalytics>> => {
  const qs = buildQuery(params);
  return dedupeAsync(`etut-analytics:${qs}`, () => apiGet(`${BASE}/analytics/${qs}`));
};

export interface FloorStudent {
  id: number;
  ad_soyad: string;
  has_photo: boolean;
  fotograf: string;
  is_my_student?: boolean;
  can_view_360?: boolean;
  telefon: string;
  veli_ad_soyad: string;
  veli_telefon: string;
}

export type FloorVisualState =
  | 'present'
  | 'late'
  | 'absent'
  | 'excused'
  | 'not_at_desk'
  | 'assigned'
  | 'temp'
  | 'empty'
  | 'maintenance';

export interface FloorSeat {
  id: string;
  masa_no: string;
  bolge: string;
  etiket: string;
  masa_tipi?: SeatType;
  masa_tipi_label?: string;
  priz_var_mi?: boolean;
  lamba_var_mi?: boolean;
  durum: SeatStatus;
  visual_state: FloorVisualState;
  assignment_id: string | null;
  temp_id: string | null;
  temp_until: string | null;
  exemption_periods?: string[];
  student: FloorStudent | null;
  attendance: {
    durum: AttendanceStatus;
    durum_label: string;
    giris_saati: string | null;
    cikis_saati: string | null;
    notlar: string;
  } | null;
  locker: {
    assignment_id: string;
    dolap_no: string;
    blok: string;
    anahtar_durumu: KeyStatus;
    anahtar_durumu_label: string;
  } | null;
}

export interface FloorData {
  tarih: string;
  role: { is_admin: boolean; is_coach: boolean };
  halls: EtutHall[];
  selected_hall: EtutHall | null;
  sessions: EtutAttendanceSession[];
  active_session: EtutAttendanceSession | null;
  working_periods?: EtutScheduleSlot[];
  seats: FloorSeat[];
  lockers: EtutLocker[];
  inbox: {
    attendance_alerts: Array<{
      kind: string;
      seat_id: string;
      masa_no: string;
      ogrenci_id: number;
      ogrenci_adi: string;
      label: string;
    }>;
    exempted_today_count?: number;
    pending_keys: Array<{
      assignment_id: string;
      locker_id: string;
      dolap_no: string;
      ogrenci_id: number;
      ogrenci_adi: string;
    }>;
    pending_keys_total: number;
    temp_active: Array<{
      id: string;
      hall_adi: string;
      masa_no: string;
      ogrenci_id: number;
      ogrenci_adi: string;
      beklenen_bitis_zamani: string;
    }>;
    unassigned_count: number;
    unassigned_students: Array<{
      ogrenci_id: number;
      ad_soyad: string;
      has_photo: boolean;
    }>;
  };
}

export const fetchEtutFloor = (params?: {
  hall_id?: string;
  tarih?: string;
  session_id?: string;
}): Promise<ApiResponse<FloorData>> => apiGet(`${BASE}/floor/${buildQuery(params || {})}`);

export const moveEtutSeat = (payload: {
  assignment_id: string;
  target_hall_id: string;
  target_seat_id: string;
}): Promise<ApiResponse<{ moved: boolean; new_seat_id: string; masa_no: string }>> =>
  apiPost(`${BASE}/seats/move/`, payload);

/** CSRF-korumalı CSV indirme. */
export async function downloadEtutCsv(payload: {
  filename: string;
  headers: string[];
  rows: (string | number)[][];
}): Promise<void> {
  await ensureCsrfCookie();
  const csrf = getCsrfToken();
  const url = resolveApiUrl(`${BASE}/exports/csv/`);
  const resp = await fetch(url, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...getContextHeaders(),
      ...(csrf ? { 'X-CSRFToken': csrf } : {}),
    },
    body: JSON.stringify(payload),
  });
  if (!resp.ok) {
    throw new Error('Dışa aktarma başarısız oldu.');
  }
  const blob = await resp.blob();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${payload.filename}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ─── Parity: WhatsApp Veli Bildirimleri & Sunucu Taraflı Exportlar ───────── */
export interface EtutNotifyConfig {
  is_active: boolean;
  absent_template_id: string | null;
  late_template_id: string | null;
  exit_template_id: string | null;
}

export interface EtutNotifyPreviewItem {
  ogrenci_id: number;
  ogrenci_adi: string;
  veli_adi: string;
  veli_telefon: string;
  has_phone: boolean;
  already_sent: boolean;
}

export const getEtutNotifyConfig = (): Promise<ApiResponse<EtutNotifyConfig>> =>
  apiGet(`${BASE}/notify-config/`);

export const previewEtutNotify = (
  sessionId: string,
  olay: 'ABSENT' | 'LATE' | 'EXIT'
): Promise<ApiResponse<{ olay: string; items: EtutNotifyPreviewItem[]; total: number }>> =>
  apiPost(`${BASE}/attendance/sessions/${sessionId}/notify/preview/`, { olay });

export const sendEtutNotify = (
  sessionId: string,
  olay: 'ABSENT' | 'LATE' | 'EXIT',
  ogrenciIds: number[]
): Promise<ApiResponse<{ queued: number; skipped: number }>> =>
  apiPost(`${BASE}/attendance/sessions/${sessionId}/notify/send/`, {
    olay,
    ogrenci_ids: ogrenciIds,
  });

export function etutExportUrl(
  kind: 'seats' | 'seating-plan' | 'lockers' | 'schedule' | 'attendance-sheet',
  params?: Record<string, string>,
): string {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
  return resolveApiUrl(`${BASE}/exports/${kind}/${qs}`);
}

export async function downloadEtutExportFile(url: string, fallbackName: string): Promise<void> {
  const resp = await fetch(url, {
    credentials: 'include',
    headers: {
      ...getContextHeaders(),
    },
  });
  const ctype = resp.headers.get('content-type') || '';
  if (!resp.ok || ctype.includes('application/json')) {
    let msg = 'Dosya indirilemedi.';
    try {
      const data = await resp.json();
      if (data?.error) msg = String(data.error);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  const blob = await resp.blob();
  const disp = resp.headers.get('content-disposition') || '';
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = match?.[1] || fallbackName;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}

