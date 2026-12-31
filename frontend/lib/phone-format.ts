/**
 * Türkiye telefon formatı — TEK KAYNAK (giriş ve gösterim: 0XXX XXX XX XX)
 * Örnek: +90 532 555 00 00, 0090 532 555 00 00, 5325550000 -> 0532 555 00 00
 */

/** Türkiye telefonu için normalize edilmiş 10 haneli rakamları döndürür (+90 / 0090 / 090 / 0 temizlenir). */
export function normalizeTrPhoneDigits(value: string | null | undefined): string {
  let digits = (value || "").replace(/\D/g, "");
  if (digits.startsWith("0090")) {
    digits = digits.slice(4);
  } else if (digits.startsWith("090")) {
    digits = digits.slice(3);
  } else if (digits.startsWith("90")) {
    digits = digits.slice(2);
  }
  while (digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return digits;
}

/** Kullanıcı yazarken veya yapıştırırken otomatik biçimlendirme (0XXX XXX XX XX) */
export function formatPhoneInput(value: string | null | undefined): string {
  let digits = (value || "").replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("0090")) {
    digits = digits.slice(4);
  } else if (digits.startsWith("090")) {
    digits = digits.slice(3);
  } else if (digits.startsWith("90")) {
    digits = digits.slice(2);
  }
  while (digits.startsWith("00")) {
    digits = digits.slice(1);
  }
  if (!digits) return "";
  if (!digits.startsWith("0")) {
    digits = "0" + digits;
  }

  digits = digits.slice(0, 11);

  if (digits.length <= 4) return digits;
  if (digits.length <= 7) return `${digits.slice(0, 4)} ${digits.slice(4)}`;
  if (digits.length <= 9) return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7)}`;
  return `${digits.slice(0, 4)} ${digits.slice(4, 7)} ${digits.slice(7, 9)} ${digits.slice(9, 11)}`;
}

/** Standart kısa ad (form ve gösterim aynı: 0XXX XXX XX XX) */
export const formatPhone = formatPhoneInput;

/** Sayfada gösterim — ham değeri biçimlendirilmiş metne çevirir */
export function formatPhoneDisplay(phone: string | null | undefined): string {
  if (!phone) return "";
  const formatted = formatPhoneInput(phone);
  return formatted || phone.trim();
}

/** tel: / wa.me linkleri için yalnızca rakamlar */
export function phoneDigits(phone: string): string {
  return (phone || "").replace(/\D/g, "");
}

/**
 * Birden fazla telefon — satır / virgül / noktalı virgül / tire ile ayrılmış.
 * Örn. "0442…\n0540…" veya "0442…-0540…-0530…"
 */
export function parsePhoneList(raw: string | null | undefined): string[] {
  if (!raw?.trim()) return [];
  const parts = raw
    .replace(/(\d)\s*[-–—]\s*(?=\d)/g, "$1\n")
    .split(/[\n,;|]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const digits = phoneDigits(part);
    if (digits.length < 10) continue;
    if (seen.has(digits)) continue;
    seen.add(digits);
    out.push(formatPhoneDisplay(part) || part);
  }
  return out;
}

/** Admin kaydı için satır satır telefon listesi */
export function formatPhoneListInput(raw: string | null | undefined): string {
  return parsePhoneList(raw).join("\n");
}
