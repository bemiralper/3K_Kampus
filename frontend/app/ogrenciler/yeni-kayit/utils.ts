import type { WizardData } from "./types";
import {
  formatPhone,
  normalizeTrPhoneDigits,
} from "@/lib/phone-format";
import {
  formatAddressInputTr as formatAddress,
  formatNameInputTr as titleCase,
} from "@/lib/text-format";
import { isValidEmail, validateTcKimlik } from "@/lib/kimlik-form-utils";

// Tek kaynak re-export (eski import yolları kırılmasın)
export {
  formatPhone,
  normalizeTrPhoneDigits,
  titleCase,
  formatAddress,
  validateTcKimlik,
  isValidEmail,
};

// Format date for display
export function formatDate(dateStr: string): string {
  if (!dateStr) return "-";
  const date = new Date(dateStr);
  return date.toLocaleDateString("tr-TR");
}

/** Kullanıcının anlamlı veri girip girmediğini kontrol eder (sistem varsayılanları hariç). */
export function hasWizardUserInput(data: WizardData): boolean {
  const { student, enrollment, address, guardians, package: pkg, veliSecimi } = data;

  if (student.kayit_turu != null) return true;
  if (student.tc_kimlik_no.trim()) return true;
  if (student.ad.trim()) return true;
  if (student.soyad.trim()) return true;
  if (student.dogum_tarihi) return true;
  if (student.cinsiyet != null) return true;
  if (student.email.trim()) return true;
  if (student.telefon.trim()) return true;

  if (enrollment.sinif_seviyesi != null) return true;
  if (enrollment.alan != null) return true;
  if (enrollment.ogrenci_no.trim()) return true;
  if (enrollment.school_id != null) return true;
  if (enrollment.referans.trim()) return true;

  if (address.adres_turu != null) return true;
  if (address.posta_kodu.trim()) return true;
  if (address.acik_adres.trim()) return true;
  if (address.ilce_adi?.trim()) return true;

  if (veliSecimi != null) return true;
  if (guardians.length > 0) return true;

  if (pkg.paketler.length > 0) return true;
  if (pkg.ek_hizmet_ids.length > 0) return true;
  if (pkg.deneme_paketi_id != null) return true;

  return false;
}

/** Düzeltülen alanların kırmızı hata durumunu kaldırır (ileri validasyon sonrası). */
export function clearResolvedWizardErrors(
  errors: Record<string, string>,
  data: WizardData,
): Record<string, string> {
  const next = { ...errors };

  const drop = (key: string, ok: boolean) => {
    if (ok && next[key]) delete next[key];
  };

  drop("kayit_turu", data.student.kayit_turu != null);
  drop(
    "tc_kimlik_no",
    Boolean(
      data.student.tc_kimlik_no &&
        data.student.tc_kimlik_no.length === 11 &&
        validateTcKimlik(data.student.tc_kimlik_no),
    ),
  );
  drop("ad", Boolean(data.student.ad.trim()));
  drop("soyad", Boolean(data.student.soyad.trim()));
  drop("dogum_tarihi", Boolean(data.student.dogum_tarihi));
  drop("cinsiyet", data.student.cinsiyet != null);
  drop("email", isValidEmail(data.student.email));

  drop("ogrenci_no", Boolean(data.enrollment.ogrenci_no.trim()));
  drop("egitim_yili", data.enrollment.egitim_yili != null);
  drop("sinif_seviyesi", data.enrollment.sinif_seviyesi != null);
  drop("alan", data.enrollment.alan != null);
  drop("giris_tarihi", Boolean(data.enrollment.giris_tarihi));
  drop("giris_turu", data.enrollment.giris_turu != null);

  drop("adres_turu", data.address.adres_turu != null);
  drop("il", data.address.il != null);
  drop(
    "ilce",
    data.address.ilce != null || Boolean(data.address.ilce_adi?.trim()),
  );
  drop("ilce_adi", Boolean(data.address.ilce_adi?.trim()));
  drop("acik_adres", Boolean(data.address.acik_adres.trim()));

  drop("veli_secimi", data.veliSecimi != null);
  data.guardians.forEach((g, index) => {
    drop(`guardian_${index}_yakinlik_turu`, g.yakinlik_turu != null);
    drop(
      `guardian_${index}_tc_kimlik_no`,
      Boolean(g.tc_kimlik_no && g.tc_kimlik_no.length === 11 && validateTcKimlik(g.tc_kimlik_no)),
    );
    drop(`guardian_${index}_ad`, Boolean(g.ad.trim()));
    drop(`guardian_${index}_soyad`, Boolean(g.soyad.trim()));
    drop(
      `guardian_${index}_telefon`,
      normalizeTrPhoneDigits(g.telefon).length === 10,
    );
    drop(`guardian_${index}_email`, isValidEmail(g.email));
    drop(`guardian_${index}_adres_il`, Boolean(g.adres?.il));
    drop(`guardian_${index}_adres_acik_adres`, Boolean(g.adres?.acik_adres?.trim()));
  });

  const hasPaket =
    (data.package.paketler || []).length > 0 ||
    (data.package.ek_hizmet_ids || []).length > 0 ||
    data.package.deneme_paketi_id != null ||
    (data.package.yayin_paketi_ids || []).length > 0;
  drop("paket", hasPaket);

  return next;
}

// Get age from birth date
export function calculateAge(birthDate: string): number | null {
  if (!birthDate) return null;
  const birth = new Date(birthDate);
  const today = new Date();
  let age = today.getFullYear() - birth.getFullYear();
  const monthDiff = today.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getDate() < birth.getDate())) {
    age--;
  }
  return age;
}
