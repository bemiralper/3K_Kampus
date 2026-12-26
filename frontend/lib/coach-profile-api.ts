import { apiGet, apiPatch, apiPost, resolveApiUrl, type ApiResponse } from "@/lib/api";

export type CoachMeProfile = {
  id: number;
  teacher_id: number;
  teacher_full_name: string;
  teacher_fotograf: string | null;
  capacity: number;
  is_active: boolean;
  is_coach: boolean;
  current_student_count: number;
  available_capacity: number;
  telefon: string;
  cep_telefon: string;
  email: string;
};

export type CoachMeUpdatePayload = {
  telefon?: string;
  cep_telefon?: string;
  email?: string;
};

export type CoachPeriodCount = {
  toplam: number;
  bu_hafta: number;
  bu_ay: number;
};

export type CoachSelfStats = {
  ogrenciler: {
    aktif_ogrenci: number;
    kapasite: number;
    bos_kapasite: number;
    riskli_ogrenci: number;
    odev_takibi: number;
  };
  odevler: {
    verilen: CoachPeriodCount;
    tamamlanan: number;
    devam_eden: number;
    geciken: number;
    bekleyen_kontrol: number;
  };
  gorusmeler: {
    ogrenci: CoachPeriodCount;
    veli: CoachPeriodCount;
    tamamlanan_toplam: number;
    bugun_planli: number;
  };
  gorevler: {
    bekleyen: number;
    bugun: number;
    geciken: number;
    tamamlanan: number;
    tamamlanamayan: number;
  };
};

export type ChangePasswordPayload = {
  current_password: string;
  new_password: string;
  new_password_confirm: string;
};

export async function fetchCoachMe(): Promise<ApiResponse<CoachMeProfile>> {
  return apiGet<CoachMeProfile>("/api/coaching/coaches/me/");
}

export async function updateCoachMe(
  payload: CoachMeUpdatePayload,
): Promise<ApiResponse<CoachMeProfile>> {
  return apiPatch<CoachMeProfile>("/api/coaching/coaches/me/", payload);
}

export async function fetchCoachMeStats(): Promise<ApiResponse<CoachSelfStats>> {
  return apiGet<CoachSelfStats>("/api/coaching/coaches/me/stats/");
}

export async function changePassword(
  payload: ChangePasswordPayload,
): Promise<ApiResponse<{ message?: string }>> {
  return apiPost<{ message?: string }>("/auth/api/change-password/", payload);
}

export async function uploadCoachPhoto(
  personelId: number,
  file: File,
): Promise<{ success: boolean; fotograf_url?: string; error?: string }> {
  const formData = new FormData();
  formData.append("fotograf", file);

  try {
    const response = await fetch(
      resolveApiUrl(`/personel/api/${personelId}/upload-foto/`),
      {
        method: "POST",
        body: formData,
        credentials: "include",
      },
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        success: false,
        error: (data && (data.error || data.message)) || "Fotoğraf yüklenemedi.",
      };
    }
    return data ?? { success: true };
  } catch {
    return { success: false, error: "Sunucuya bağlanılamadı." };
  }
}

export async function deleteCoachPhoto(
  personelId: number,
): Promise<{ success: boolean; error?: string }> {
  try {
    const response = await fetch(
      resolveApiUrl(`/personel/api/${personelId}/delete-foto/`),
      {
        method: "DELETE",
        credentials: "include",
      },
    );
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      return {
        success: false,
        error: (data && (data.error || data.message)) || "Fotoğraf silinemedi.",
      };
    }
    return data ?? { success: true };
  } catch {
    return { success: false, error: "Sunucuya bağlanılamadı." };
  }
}
