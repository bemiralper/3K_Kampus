"use client";

import { TEMPLATE_VARIABLES } from "./composer-utils";

const VAR_META_MAP = new Map<string, { label: string; group: string }>(
  TEMPLATE_VARIABLES.map((v) => [v.key, { label: v.label, group: v.group }]),
);

const EXTRA_VAR_LABELS: Record<string, { label: string; group: string }> = {
  baslangic_tarihi: { label: "Başlangıç tarihi", group: "yoklama" },
  bitis_tarihi: { label: "Bitiş tarihi", group: "yoklama" },
  devamsizlik_sayisi: { label: "Devamsızlık sayısı", group: "yoklama" },
  devamsizlik_ozet: { label: "Devamsızlık özeti", group: "yoklama" },
  devamsizlik_tarihi: { label: "Devamsızlık tarihi", group: "yoklama" },
  telafi_bilgi: { label: "Telafi bilgisi", group: "ozel_ders" },
  ders_konusu: { label: "Ders konusu", group: "ozel_ders" },
  gec_geldigi_gun_sayisi: { label: "Geç geldiği gün", group: "yoklama" },
  gelmedigi_gun_sayisi: { label: "Gelmediği gün", group: "yoklama" },
  izinli_gun_sayisi: { label: "İzinli gün", group: "yoklama" },
  devam_gun_sayisi: { label: "Devam ettiği gün", group: "yoklama" },
  gecikme_gun_sayisi: { label: "Gecikme günü", group: "finans" },
  sinav_turu: { label: "Sınav türü", group: "sinav" },
  net_sayisi: { label: "Net", group: "sinav" },
  puan: { label: "Puan", group: "sinav" },
  siralama: { label: "Sıralama", group: "sinav" },
  donem: { label: "Dönem", group: "genel" },
  ay: { label: "Ay", group: "genel" },
  gun: { label: "Gün", group: "genel" },
  kurum: { label: "Kurum", group: "genel" },
  tutar: { label: "Tutar", group: "finans" },
  odeme_tarihi: { label: "Ödeme tarihi", group: "finans" },
  banka_bilgisi: { label: "Banka bilgisi", group: "finans" },
  link: { label: "Bağlantı", group: "genel" },
  telefon: { label: "Telefon", group: "genel" },
  adres: { label: "Adres", group: "genel" },
};

const TR_WORDS: Record<string, string> = {
  ozel: "Özel",
  ders: "Ders",
  ogrenci: "Öğrenci",
  ogretmen: "Öğretmen",
  veli: "Veli",
  personel: "Personel",
  gelmedi: "Gelmedi",
  geldi: "Geldi",
  telafi: "Telafi",
  iptal: "İptal",
  islendi: "İşlendi",
  devamsizlik: "Devamsızlık",
  takvim: "Takvim",
  yoklama: "Yoklama",
  kutuphane: "Kütüphane",
  sinif: "Sınıf",
  etut: "Etüt",
  odev: "Ödev",
  plan: "Plan",
  rapor: "Rapor",
  sinav: "Sınav",
  karne: "Karne",
  hatirlatma: "Hatırlatma",
  cevap: "Cevap",
  anahtari: "Anahtarı",
  sonuc: "Sonuç",
  giris: "Giriş",
  belgesi: "Belgesi",
  salon: "Salon",
  sira: "Sıra",
  duyuru: "Duyuru",
  bilgilendirme: "Bilgilendirme",
  toplu: "Toplu",
  mesaj: "Mesaj",
  odeme: "Ödeme",
  taksit: "Taksit",
  gecikmis: "Gecikmiş",
  gecikme: "Gecikme",
  tahsilat: "Tahsilat",
  makbuz: "Makbuz",
  kayit: "Kayıt",
  sozlesme: "Sözleşme",
  sohbet: "Sohbet",
  acilis: "Açılış",
  dogum: "Doğum",
  gunu: "Günü",
  gorusme: "Görüşme",
  koc: "Koç",
  kocluk: "Koçluk",
  gun: "Gün",
  sonu: "Sonu",
  programi: "Programı",
  program: "Program",
  haftalik: "Haftalık",
  aylik: "Aylık",
  gorsel: "Görsel",
  metin: "Metin",
  pdf: "PDF",
  video: "Video",
  genel: "Genel",
  finans: "Finans",
  muhasebe: "Muhasebe",
  bursluluk: "Bursluluk",
  deneme: "Deneme",
  basvuru: "Başvuru",
  onay: "Onay",
  eksik: "Eksik",
  teslim: "Teslim",
  saati: "Saati",
  cikis: "Çıkış",
  gec: "Geç",
  geldigi: "Geldiği",
  gelmedigi: "Gelmediği",
  sayisi: "Sayısı",
  baslangic: "Başlangıç",
  bitis: "Bitiş",
  tarihi: "Tarihi",
  tarih: "Tarih",
  adi: "Adı",
  ad: "Ad",
  numarasi: "Numarası",
  izinli: "İzinli",
  plani: "Planı",
  raporu: "Raporu",
  sozlesmesi: "Sözleşmesi",
  hosgeldin: "Hoşgeldin",
  mesaji: "Mesajı",
  gunluk: "Günlük",
  ozet: "Özet",
  ozeti: "Özeti",
  gecmisi: "Geçmişi",
  calisma: "Çalışma",
  yonetim: "Yönetim",
  makbuzu: "Makbuzu",
  atama: "Atama",
  bilgi: "Bilgi",
  bildirim: "Bildirim",
  etkinlik: "Etkinlik",
};

/** snake_case şablon adlarını alt çizgiden temiz bölünebilir (<wbr />) hale getirir; kopyalanınca tam metin kalır. */
export function WrappableSlug({ text }: { text: string }) {
  const parts = (text || "").split("_");
  return (
    <>
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 ? (
            <>
              _<wbr />
            </>
          ) : null}
        </span>
      ))}
    </>
  );
}

export function getTemplateVarLabel(key: string): string {
  return shortVarLabel(key).label;
}

/**
 * Kart önizlemelerinde ham `*{{ogrenci_ad}}*` sözdizimi yerine okunur düz Türkçe metin üretir.
 */
export function formatTemplatePlainPreview(text: string): string {
  if (!text) return "";
  return text
    .replace(/\r\n/g, "\n")
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k: string) => `[${shortVarLabel(k).label}]`)
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/~([^~\n]+)~/g, "$1")
    .replace(/\s*\n\s*/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function shortVarLabel(key: string): { label: string; group: string } {
  const known = VAR_META_MAP.get(key) || EXTRA_VAR_LABELS[key];
  if (known) {
    const clean = known.label.replace(/\s*\([^)]*\)\s*/g, "").trim();
    return { label: clean || known.label, group: known.group };
  }
  const fallback = key
    .split("_")
    .filter(Boolean)
    .map((w) => TR_WORDS[w.toLowerCase()] || w.charAt(0).toLocaleUpperCase("tr-TR") + w.slice(1))
    .join(" ");
  return { label: fallback || key, group: "genel" };
}

function cleanUsageText(raw: string): string {
  let text = (raw || "").trim();
  // "Özel Ders — Özel ders — öğrenci gelmedi (telafi) (Veli)" ve
  // "Akademik — Öğretmen Programı — Öğretmen Programı (Personel)" tekrarlarını temizle
  const parts = text.split(/\s*[—–]\s*/).map((p) => p.trim()).filter(Boolean);
  const cleanedParts: string[] = [];
  for (const part of parts) {
    const low = part.toLocaleLowerCase("tr-TR");
    const prev = cleanedParts[cleanedParts.length - 1];
    if (prev) {
      const prevLow = prev.toLocaleLowerCase("tr-TR");
      if (low === prevLow || low.startsWith(prevLow)) {
        cleanedParts[cleanedParts.length - 1] = part;
        continue;
      }
      if (prevLow.startsWith(low)) {
        continue;
      }
    }
    cleanedParts.push(part);
  }
  return cleanedParts.join(" — ");
}

/** Aynı otomasyon etiketlerini tekilleştirip tekrarlayan bağlama metnini temizler. */
export function dedupeUsageLabels(
  usages?: Array<{ label: string; is_active?: boolean }> | null,
): string[] {
  if (!usages?.length) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of usages) {
    const cleaned = cleanUsageText(u.label);
    if (!cleaned) continue;
    const key = cleaned.toLocaleLowerCase("tr-TR");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

/** Teknik snake_case şablon adından okunaklı Türkçe kart başlığı üretir. */
export function humanizeTemplateTitle(
  name: string,
  usages?: Array<{ label: string }> | null,
): string {
  const uniqueUsages = dedupeUsageLabels(usages);
  if (uniqueUsages.length > 0) {
    return uniqueUsages[0].replace(/\s*\(PDF\)\s*/gi, " · PDF ").replace(/\s+/g, " ").trim();
  }
  const tokens = (name || "")
    .toLowerCase()
    .split(/[_\-\s]+/)
    .filter(Boolean);
  if (!tokens.length) return name || "Şablon";

  const last = tokens[tokens.length - 1];
  const audience =
    last === "veli" || last === "ogrenci" || last === "ogretmen" || last === "personel"
      ? TR_WORDS[last]
      : "";
  const bodyTokens = audience ? tokens.slice(0, -1) : tokens;
  const rawMain = bodyTokens
    .map((w) => TR_WORDS[w] || (w.charAt(0).toLocaleUpperCase("tr-TR") + w.slice(1)));
  const dedupedMain: string[] = [];
  for (const word of rawMain) {
    if (
      dedupedMain.length > 0
      && dedupedMain[dedupedMain.length - 1].toLocaleLowerCase("tr-TR") === word.toLocaleLowerCase("tr-TR")
    ) {
      continue;
    }
    dedupedMain.push(word);
  }
  const main = dedupedMain.join(" ");
  if (!main) return audience || name;
  return audience ? `${main} · ${audience}` : main;
}
