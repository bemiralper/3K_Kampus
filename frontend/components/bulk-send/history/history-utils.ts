import type { CampaignItem } from "@/lib/communication-api";

export interface DisjointSegments {
  total: number;
  read: number;
  deliveredOnly: number;
  sentOnly: number;
  failed: number;
  remaining: number;
  remainingLabel: "İptal" | "Kuyrukta";
  pct: (n: number) => number;
}

/**
 * Backend `CampaignStatsService` kümülatif sayaçlarını ayrık segmentlere çevirir.
 * - `sent_count` = SENT + DELIVERED + READ
 * - `delivered_count` = DELIVERED + READ
 * - `read_count` = READ
 * - `failed_count` = FAILED
 * Not: Okundu bilgisi kapalı olan alıcılar Meta tarafından `READ` olarak
 * dönmez; bu nedenle `deliveredOnly` asla "kesin okunmadı" diye etiketlenmez.
 */
export function computeSegments(c: CampaignItem): DisjointSegments {
  const total = Math.max(0, c.total_recipients || 0);
  const denom = Math.max(1, total);
  const read = Math.max(0, c.read_count || 0);
  const deliveredOnly = Math.max(0, (c.delivered_count || 0) - read);
  const sentOnly = Math.max(0, (c.sent_count || 0) - (c.delivered_count || 0));
  const failed = Math.max(0, c.failed_count || 0);
  const accounted = read + deliveredOnly + sentOnly + failed;
  const remaining = Math.max(0, total - accounted);
  const remainingLabel: "İptal" | "Kuyrukta" =
    c.status === "CANCELLED" ? "İptal" : "Kuyrukta";
  return {
    total,
    read,
    deliveredOnly,
    sentOnly,
    failed,
    remaining,
    remainingLabel,
    pct: (n: number) => Math.min(100, Math.max(0, (n / denom) * 100)),
  };
}

export interface LoadedSliceSummary {
  count: number;
  recipients: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  deliveryRate: number | null;
  readRate: number | null;
  issueCampaigns: number;
  liveCampaigns: number;
}

/** Yalnızca mevcut ekranda yüklü satırlardan gerçek ağırlıklı özet üretir. */
export function computeLoadedSummary(items: CampaignItem[]): LoadedSliceSummary {
  let recipients = 0;
  let sent = 0;
  let delivered = 0;
  let read = 0;
  let failed = 0;
  let issueCampaigns = 0;
  let liveCampaigns = 0;

  for (const c of items) {
    recipients += c.total_recipients || 0;
    sent += c.sent_count || 0;
    delivered += c.delivered_count || 0;
    read += c.read_count || 0;
    failed += c.failed_count || 0;
    if ((c.failed_count || 0) > 0 || c.status === "FAILED" || c.status === "PARTIAL") {
      issueCampaigns += 1;
    }
    if (c.status === "CONFIRMED" || c.status === "QUEUED" || c.status === "PROCESSING") {
      liveCampaigns += 1;
    }
  }

  return {
    count: items.length,
    recipients,
    sent,
    delivered,
    read,
    failed,
    deliveryRate: sent > 0 ? Math.round((delivered / sent) * 1000) / 10 : null,
    readRate: sent > 0 ? Math.round((read / sent) * 1000) / 10 : null,
    issueCampaigns,
    liveCampaigns,
  };
}

export interface LineInfo {
  code: string;
  label: string;
  tone: "accounting" | "coaching" | "default";
}

export function lineMeta(name?: string | null): LineInfo | null {
  const clean = (name || "").trim();
  if (!clean) return null;
  const lower = clean.toLocaleLowerCase("tr-TR");
  if (lower.includes("muhasebe") || lower.includes("finans")) {
    return { code: "M", label: clean.replace(/^3K Kampüs\s+/i, ""), tone: "accounting" };
  }
  if (lower.includes("koç") || lower.includes("koc")) {
    return { code: "K", label: clean.replace(/^3K Kampüs\s+/i, ""), tone: "coaching" };
  }
  return { code: clean.slice(0, 1).toLocaleUpperCase("tr-TR"), label: clean.replace(/^3K Kampüs\s+/i, ""), tone: "default" };
}

export type BadgeTone = "ok" | "blue" | "warn" | "bad" | "read" | "muted";

export interface StatusMeta {
  label: string;
  tone: BadgeTone;
  live?: boolean;
}

const CAMPAIGN_STATUS_MAP: Record<string, StatusMeta> = {
  DRAFT: { label: "Taslak", tone: "muted" },
  CONFIRMED: { label: "Kuyruğa alınıyor", tone: "blue", live: true },
  QUEUED: { label: "Kuyrukta", tone: "blue", live: true },
  PROCESSING: { label: "Gönderiliyor", tone: "blue", live: true },
  COMPLETED: { label: "Tamamlandı", tone: "ok" },
  PARTIAL: { label: "Kısmi", tone: "warn" },
  CANCELLED: { label: "İptal edildi", tone: "muted" },
  FAILED: { label: "Başarısız", tone: "bad" },
};

export function campaignStatusMeta(status: string): StatusMeta {
  return CAMPAIGN_STATUS_MAP[status] || { label: status || "Belirsiz", tone: "muted" };
}

const MESSAGE_STATUS_MAP: Record<string, StatusMeta> = {
  PENDING: { label: "Bekliyor", tone: "muted" },
  QUEUED: { label: "Kuyrukta", tone: "muted" },
  SENDING: { label: "Gönderiliyor", tone: "blue", live: true },
  SENT: { label: "Gönderildi", tone: "blue" },
  DELIVERED: { label: "İletildi", tone: "ok" },
  READ: { label: "Okundu", tone: "read" },
  FAILED: { label: "Başarısız", tone: "bad" },
  CANCELLED: { label: "İptal", tone: "muted" },
};

export function messageStatusMeta(status: string): StatusMeta {
  return MESSAGE_STATUS_MAP[status] || { label: status || "Belirsiz", tone: "muted" };
}

export function contactRoleLabel(contactType?: string): string {
  switch ((contactType || "").toUpperCase()) {
    case "OGRENCI":
    case "STUDENT":
      return "Öğrenci";
    case "VELI":
    case "PARENT":
      return "Veli";
    case "PERSONEL":
    case "STAFF":
      return "Personel";
    default:
      return contactType ? contactType : "Kayıtsız";
  }
}

export function getInitials(name?: string | null): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase("tr-TR");
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase("tr-TR");
}

export function formatDateTimeExact(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDateTimeShort(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("tr-TR", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatRelativeTr(value?: string | null): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  const diffMs = Date.now() - d.getTime();
  if (diffMs < 0) {
    const mins = Math.round(Math.abs(diffMs) / 60000);
    if (mins < 60) return `${mins} dk sonra`;
    const hrs = Math.round(mins / 60);
    if (hrs < 24) return `${hrs} sa sonra`;
    return `${Math.round(hrs / 24)} gün sonra`;
  }
  const mins = Math.round(diffMs / 60000);
  if (mins < 1) return "az önce";
  if (mins < 60) return `${mins} dk önce`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} sa önce`;
  const days = Math.round(hrs / 24);
  if (days === 1) return "dün";
  if (days < 30) return `${days} gün önce`;
  return formatDateTimeShort(value);
}

/** Meta / kuyruk hata metni için kısa, dürüst kullanıcı rehberi. */
export function buildErrorHint(raw?: string | null): string | null {
  const s = (raw || "").toLocaleLowerCase("tr-TR");
  if (!s) return null;
  if (s.includes("131026") || s.includes("undeliverable") || s.includes("whatsapp")) {
    return "Numarada WhatsApp kullanılmıyor olabilir veya alıcı mesajı reddetti.";
  }
  if (s.includes("131049") || s.includes("ecosystem") || s.includes("healthy")) {
    return "Meta ekosistem limiti nedeniyle bekletildi; daha sonra tekrar denenebilir.";
  }
  if (s.includes("130429") || s.includes("rate") || s.includes("spam") || s.includes("hız")) {
    return "Gönderim hız sınırına ulaşıldı; kuyruk aralıklı tekrar dener.";
  }
  if (s.includes("131047") || s.includes("24")) {
    return "24 saatlik pencere kapalı; yalnızca onaylı Meta şablonu gönderilebilir.";
  }
  if (s.includes("132000") || s.includes("132001") || s.includes("param") || s.includes("template") || s.includes("şablon")) {
    return "Şablon parametre sayısı veya onay durumu kontrol edilmeli.";
  }
  if (s.includes("invalid") || s.includes("geçersiz") || s.includes("phone") || s.includes("telefon")) {
    return "Telefon numarasının biçimini ve ülke kodunu kontrol edin.";
  }
  return null;
}

const SOURCE_MODULE_LABELS: Record<string, string> = {
  odev: "Ödev",
  yoklama_bildirim: "Kütüphane Yoklama",
  akademik_yoklama: "Sınıf Yoklama",
  ozel_ders: "Özel Ders",
  ogrenci: "Öğrenci Kayıt",
  odeme: "Ödeme",
  akademik: "Akademik",
  "finans.gun_sonu": "Gün Sonu Raporu",
  sinav: "Sınav",
  manual: "Manuel",
  koc: "Koçluk",
  devamsizlik: "Devamsızlık",
  dogum_gunu: "Doğum Günü",
  forward: "İletilen",
};

export function sourceModuleLabel(key?: string | null): string {
  const clean = (key || "").trim();
  if (!clean) return "Manuel";
  return SOURCE_MODULE_LABELS[clean] || clean.replace(/[._-]+/g, " ");
}

