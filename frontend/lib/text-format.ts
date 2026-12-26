/** Türkçe harfleri ASCII karşılığına indirger: İpek↔ipek, Güneş↔gunes, Işık↔isik. */
const TR_FOLD_RE = /[İIıiÇçĞğÖöŞşÜü]/g;
const TR_FOLD_MAP: Record<string, string> = {
  İ: "i",
  I: "i",
  ı: "i",
  i: "i",
  Ç: "c",
  ç: "c",
  Ğ: "g",
  ğ: "g",
  Ö: "o",
  ö: "o",
  Ş: "s",
  ş: "s",
  Ü: "u",
  ü: "u",
};

export function trFold(value: string): string {
  return (value || "")
    .replace(TR_FOLD_RE, (ch) => TR_FOLD_MAP[ch] || ch)
    .toLocaleLowerCase("tr-TR");
}

export function trIncludes(haystack: string | null | undefined, needle: string | null | undefined): boolean {
  if (!needle) return true;
  return trFold(haystack || "").includes(trFold(needle));
}

export function trIncludesAny(
  needle: string | null | undefined,
  ...fields: (string | null | undefined)[]
): boolean {
  if (!needle) return true;
  return fields.some((field) => trIncludes(field, needle));
}

/**
 * Her kelimenin ilk harfini büyük, kalanını küçük yapar (tr-TR).
 * Kaynak kütüphanesinde ünite/konu adları için kullanılır.
 * Örn: "üNİTE 1 - kAREKÖK" → "Ünite 1 - Karekök"
 */
export function toTitleCaseTr(value: string): string {
  const trimmed = (value || "").trim().replace(/\s+/g, " ");
  if (!trimmed) return "";

  return trimmed
    .split(" ")
    .map((token) =>
      token
        .split(/([-–—/])/)
        .map((part) => {
          if (!part || /^[-–—/]$/.test(part)) return part;
          const lower = part.toLocaleLowerCase("tr-TR");
          return lower.charAt(0).toLocaleUpperCase("tr-TR") + lower.slice(1);
        })
        .join(""),
    )
    .join(" ");
}

/**
 * Ad / Soyad yazarken Türkçe baş harf büyütme.
 * Sondaki boşluğu korur (çift isimli yazım bozulmaz).
 */
export function formatNameInputTr(value: string): string {
  if (!value) return "";
  const endsWithSpace = value.endsWith(" ");
  const normalized = value.replace(/\s+/g, " ");
  const body = endsWithSpace ? normalized.slice(0, -1) : normalized;
  const formatted = body
    .split(" ")
    .map((word) => {
      if (!word) return "";
      return word
        .split(/([-'])/)
        .map((part) => {
          if (!part || part === "-" || part === "'") return part;
          const lower = part.toLocaleLowerCase("tr-TR");
          return lower.charAt(0).toLocaleUpperCase("tr-TR") + lower.slice(1);
        })
        .join("");
    })
    .join(" ");
  return endsWithSpace ? `${formatted} ` : formatted;
}

const ADDRESS_KEEP_UPPER = new Set(["TC", "TR", "OSB", "AŞ", "LTD", "ŞTİ", "APT", "NO", "KAT", "BLOK"]);

/**
 * Adres yazarken akıllı Türkçe biçimlendirme.
 * "no:12/a 3. sk. a blok d:4" → "No:12/A 3. Sk. A Blok D:4"
 * Sondaki boşluğu korur; rakam/eğik çizgi/iki nokta sonrasındaki daire/blok harflerini büyük tutar.
 */
export function formatAddressInputTr(value: string): string {
  if (!value) return "";
  const endsWithSpace = value.endsWith(" ");
  const raw = value.replace(/\s+/g, " ");
  const body = endsWithSpace ? raw.slice(0, -1) : raw;

  const formatted = body
    .split(" ")
    .map((token) => {
      if (!token) return "";
      // Tek harfli blok/kapı işareti (örn. "a blok" → "A Blok")
      if (/^[a-zçğıöşü]$/i.test(token)) {
        return token.toLocaleUpperCase("tr-TR");
      }
      // "no:12/a", "d:4", "kat:2/b" gibi işaretli bölümler
      if (/[:/]/.test(token)) {
        return token
          .split(/([:/])/)
          .map((part) => {
            if (!part || part === ":" || part === "/") return part;
            // Sadece 1-2 harfli ek ("/a" → "/A", "d:" → "D:")
            if (/^[a-zçğıöşü]{1,2}$/i.test(part)) {
              const lower = part.toLocaleLowerCase("tr-TR");
              return lower.length === 1
                ? lower.toLocaleUpperCase("tr-TR")
                : lower.charAt(0).toLocaleUpperCase("tr-TR") + lower.slice(1);
            }
            const lower = part.toLocaleLowerCase("tr-TR");
            return lower.charAt(0).toLocaleUpperCase("tr-TR") + lower.slice(1);
          })
          .join("");
      }
      // Kısa bilinen kısaltmalar (örn. "osb" → "OSB")
      const bare = token.replace(/[.,;]+$/, "");
      const punct = token.slice(bare.length);
      const upper = bare.toLocaleUpperCase("tr-TR");
      if (upper === "OSB" || upper === "TR" || upper === "AŞ" || upper === "LTD" || upper === "ŞTİ") {
        return upper + punct;
      }
      if (ADDRESS_KEEP_UPPER.has(upper) && upper.length <= 2) {
        return upper + punct;
      }
      const lower = token.toLocaleLowerCase("tr-TR");
      return lower.charAt(0).toLocaleUpperCase("tr-TR") + lower.slice(1);
    })
    .join(" ");

  return endsWithSpace ? `${formatted} ` : formatted;
}
