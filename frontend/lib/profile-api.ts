import {
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  apiPostForm,
  resolveApiUrl,
  type ApiResponse,
} from "@/lib/api";
import type { User } from "@/lib/contexts/AuthContext";
import { changePassword, type ChangePasswordPayload } from "@/lib/coach-profile-api";

export type ProfileUpdatePayload = {
  username?: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  telefon?: string;
  cep_telefon?: string;
  personel_email?: string;
};

export type ProfileActivityItem = {
  id: string;
  source: "personel" | "audit";
  eylem: string;
  eylem_display: string;
  detay: string;
  ip_adresi: string;
  cihaz: string;
  isletim_sistemi: string;
  created_at: string;
};

export type ProfileSummary = {
  account: {
    id: number;
    username: string;
    date_joined: string | null;
    last_login: string | null;
    is_superuser: boolean;
    is_staff: boolean;
    role_name: string;
    role_code: string | null;
    role_level: number | null;
  };
  permissions_summary: {
    total_count: number;
    is_full_admin: boolean;
    modules: { module: string; label: string; actions: string[] }[];
  };
  accessible_scope: {
    kurumlar: { id: number; ad: string; kod?: string }[];
    subeler: { id: number; ad: string; kod?: string; kurum_id?: number }[];
  };
  security_stats: {
    toplam_giris: number;
    bu_ay_giris: number;
    bu_hafta_giris: number;
    basarisiz_giris_30g: number;
    son_giris: string | null;
    son_cikis: string | null;
    active_session_count: number;
    idle_timeout_minutes: number;
  };
  current_session: {
    ip_adresi: string;
    cihaz: string;
    isletim_sistemi: string;
    user_agent: string;
  };
  activity_logs: ProfileActivityItem[];
};

export type ImpersonateCandidate = {
  personel_id: number;
  user_id: number;
  tam_ad: string;
  username: string;
  email: string;
  fotograf: string | null;
  kurum_id: number;
  kurum_ad: string;
  sube_id: number;
  sube_ad: string;
  roles: { code: string; name: string }[];
  portals: { code: string; label: string }[];
  default_portal: string;
};

export async function fetchMyProfile(): Promise<{ success: boolean; user?: User; error?: string }> {
  try {
    const res = await fetch(resolveApiUrl("/auth/api/me/"), { credentials: "include" });
    const data = await res.json();
    if (!data.success || !data.user) {
      return { success: false, error: data.error || "Profil yüklenemedi" };
    }
    return { success: true, user: data.user as User };
  } catch {
    return { success: false, error: "Bağlantı hatası" };
  }
}

export async function updateMyProfile(
  payload: ProfileUpdatePayload,
): Promise<ApiResponse<{ user: User; message?: string }>> {
  return apiPatch<{ user: User; message?: string }>("/auth/api/me/", payload);
}

export async function uploadMyAvatar(
  file: File,
): Promise<{ success: boolean; user?: User; error?: string }> {
  const formData = new FormData();
  formData.append("fotograf", file);
  const res = await apiPostForm<{ user?: User }>("/auth/api/me/avatar/", formData);
  const user = (res as { user?: User }).user ?? res.data?.user;
  if (!res.success) {
    return { success: false, error: res.error || "Fotoğraf yüklenemedi." };
  }
  return { success: true, user };
}

export async function deleteMyAvatar(): Promise<{ success: boolean; user?: User; error?: string }> {
  const res = await apiDelete<{ user?: User }>("/auth/api/me/avatar/");
  const user = (res as { user?: User }).user ?? res.data?.user;
  if (!res.success) {
    return { success: false, error: res.error || "Fotoğraf kaldırılamadı." };
  }
  return { success: true, user };
}

export async function fetchProfileSummary(): Promise<{
  success: boolean;
  summary?: ProfileSummary;
  error?: string;
}> {
  const res = await apiGet<{ summary?: ProfileSummary }>("/auth/api/profile-summary/");
  const summary = (res as { summary?: ProfileSummary }).summary ?? res.data?.summary;
  if (!res.success || !summary) {
    return { success: false, error: res.error || "Profil özeti alınamadı." };
  }
  return { success: true, summary };
}

export type StudentImpersonateCandidate = {
  target_type: "student";
  ogrenci_id: number;
  user_id: number;
  tam_ad: string;
  username: string;
  okul_no: string;
  sinif_ad: string;
  kurum_id: number;
  kurum_ad: string;
  sube_id: number;
  sube_ad: string;
  fotograf: string | null;
  must_change_password: boolean;
};

export type ImpersonateTargetType = "personel" | "student";

export type ImpersonateCandidatesPage<T> = {
  success: boolean;
  candidates?: T[];
  total?: number;
  has_more?: boolean;
  error?: string;
};

export async function fetchImpersonateCandidates(
  query = "",
  portal = "",
  opts?: { limit?: number; offset?: number },
): Promise<ImpersonateCandidatesPage<ImpersonateCandidate>> {
  const params = new URLSearchParams();
  params.set("type", "personel");
  if (query.trim()) params.set("q", query.trim());
  if (portal.trim()) params.set("portal", portal.trim());
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  const res = await apiGet<{
    candidates?: ImpersonateCandidate[];
    total?: number;
    has_more?: boolean;
  }>(`/auth/api/impersonate/candidates/?${params.toString()}`);
  const extra = res as unknown as {
    candidates?: ImpersonateCandidate[];
    total?: number;
    has_more?: boolean;
  };
  const candidates = extra.candidates ?? res.data?.candidates;
  if (!res.success) {
    return { success: false, error: res.error || "Personel listesi alınamadı." };
  }
  return {
    success: true,
    candidates: candidates || [],
    total: extra.total ?? res.data?.total ?? (candidates?.length || 0),
    has_more: Boolean(extra.has_more ?? res.data?.has_more),
  };
}

export async function fetchStudentImpersonateCandidates(
  query = "",
  opts?: { limit?: number; offset?: number },
): Promise<ImpersonateCandidatesPage<StudentImpersonateCandidate>> {
  const params = new URLSearchParams();
  params.set("type", "student");
  if (query.trim()) params.set("q", query.trim());
  if (opts?.limit) params.set("limit", String(opts.limit));
  if (opts?.offset) params.set("offset", String(opts.offset));
  const res = await apiGet<{
    candidates?: StudentImpersonateCandidate[];
    total?: number;
    has_more?: boolean;
  }>(`/auth/api/impersonate/candidates/?${params.toString()}`);
  const extra = res as unknown as {
    candidates?: StudentImpersonateCandidate[];
    total?: number;
    has_more?: boolean;
  };
  const candidates = extra.candidates ?? res.data?.candidates;
  if (!res.success) {
    return { success: false, error: res.error || "Öğrenci listesi alınamadı." };
  }
  return {
    success: true,
    candidates: candidates || [],
    total: extra.total ?? res.data?.total ?? (candidates?.length || 0),
    has_more: Boolean(extra.has_more ?? res.data?.has_more),
  };
}

function syncBrowserSessionForSwitch(
  kurumId?: number | null,
  subeId?: number | null,
  portal?: string | null,
) {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.removeItem("3k_teacher_scope");
    sessionStorage.removeItem("3k_auth_user");
    localStorage.removeItem("3k_sp_focus_v1");
    if (kurumId) localStorage.setItem("3k_active_kurum", String(kurumId));
    if (subeId) localStorage.setItem("3k_active_sube", String(subeId));
    if (portal === "admin" || portal === "coach" || portal === "muhasebe") {
      localStorage.setItem(PORTAL_STORAGE_KEY, portal);
    } else {
      localStorage.removeItem(PORTAL_STORAGE_KEY);
    }
  } catch {
    /* ignore storage errors */
  }
}

export async function startStudentImpersonation(
  ogrenciId: number,
): Promise<{
  success: boolean;
  user?: User;
  redirect_path?: string;
  error?: string;
}> {
  const res = await apiPost<{
    user?: User;
    redirect_path?: string;
    portal?: string;
    kurum_id?: number | null;
    sube_id?: number | null;
  }>("/auth/api/impersonate/start/", {
    ogrenci_id: ogrenciId,
  });
  if (!res.success) {
    return { success: false, error: res.error || "Öğrenci hayalet giriş başlatılamadı." };
  }
  const extra = res as unknown as {
    user?: User;
    redirect_path?: string;
    portal?: string;
    kurum_id?: number | null;
    sube_id?: number | null;
  };
  const user = extra.user ?? res.data?.user;
  const redirect_path = extra.redirect_path ?? res.data?.redirect_path ?? "/ogrenci";
  const kurumId = extra.kurum_id ?? res.data?.kurum_id;
  const subeId = extra.sube_id ?? res.data?.sube_id;
  syncBrowserSessionForSwitch(kurumId, subeId, null);
  return { success: true, user, redirect_path };
}

export async function startImpersonation(
  personelId: number,
  portal?: string,
): Promise<{
  success: boolean;
  user?: User;
  redirect_path?: string;
  error?: string;
}> {
  const res = await apiPost<{
    user?: User;
    redirect_path?: string;
    portal?: string;
    kurum_id?: number | null;
    sube_id?: number | null;
  }>("/auth/api/impersonate/start/", {
    personel_id: personelId,
    ...(portal ? { portal } : {}),
  });
  if (!res.success) {
    return { success: false, error: res.error || "Hayalet giriş başlatılamadı." };
  }
  const extra = res as unknown as {
    user?: User;
    redirect_path?: string;
    portal?: string;
    kurum_id?: number | null;
    sube_id?: number | null;
  };
  const user = extra.user ?? res.data?.user;
  const redirect_path = extra.redirect_path ?? res.data?.redirect_path ?? "/dashboard";
  const switchedPortal = extra.portal ?? res.data?.portal ?? user?.active_portal ?? null;
  const kurumId = extra.kurum_id ?? res.data?.kurum_id;
  const subeId = extra.sube_id ?? res.data?.sube_id;
  syncBrowserSessionForSwitch(kurumId, subeId, switchedPortal);
  return { success: true, user, redirect_path };
}

export async function stopImpersonation(): Promise<{
  success: boolean;
  user?: User;
  redirect_path?: string;
  error?: string;
}> {
  const res = await apiPost<{
    user?: User;
    redirect_path?: string;
    kurum_id?: number | null;
    sube_id?: number | null;
  }>("/auth/api/impersonate/stop/");
  if (!res.success) {
    return { success: false, error: res.error || "Yönetici oturumuna dönülemedi." };
  }
  const extra = res as unknown as {
    user?: User;
    redirect_path?: string;
    kurum_id?: number | null;
    sube_id?: number | null;
  };
  const user = extra.user ?? res.data?.user;
  const redirect_path = extra.redirect_path ?? res.data?.redirect_path ?? "/dashboard";
  const kurumId = extra.kurum_id ?? res.data?.kurum_id;
  const subeId = extra.sube_id ?? res.data?.sube_id;
  syncBrowserSessionForSwitch(kurumId, subeId, user?.active_portal ?? "admin");
  return { success: true, user, redirect_path };
}

export { changePassword, type ChangePasswordPayload };

export type PortalView = "admin" | "coach" | "muhasebe";

const PORTAL_STORAGE_KEY = "3k_admin_portal_view";

export function readStoredPortal(): PortalView | null {
  if (typeof window === "undefined") return null;
  const v = localStorage.getItem(PORTAL_STORAGE_KEY);
  if (v === "coach" || v === "muhasebe" || v === "admin") return v;
  return null;
}

export function getAdminPortalView(): PortalView {
  return readStoredPortal() ?? "admin";
}

export function setAdminPortalView(view: PortalView) {
  if (typeof window === "undefined") return;
  localStorage.setItem(PORTAL_STORAGE_KEY, view);
}

export function portalHomePath(view: PortalView): string {
  if (view === "coach") return "/coach/dashboard";
  if (view === "muhasebe") return "/muhasebe/dashboard";
  return "/dashboard";
}

/** Seçilen paneli hatırlar ve oturum yetkisini o panele bağlar. */
export async function activatePortal(
  view: PortalView,
): Promise<{ success: boolean; user?: User; error?: string }> {
  const res = await apiPost<User>("/auth/api/portal/", { portal: view });
  const user = (res as { user?: User }).user;
  if (!res.success) {
    return { success: false, error: res.error || "Panel seçilemedi" };
  }
  setAdminPortalView(view);
  return { success: true, user };
}
