"use client";

import type { CampaignItem } from "@/lib/communication-api";

/** Kampanya sayaçlarından segment yüzdeleri — toplam alıcıya göre. */
export function campaignSegments(c: CampaignItem) {
  const total = Math.max(1, c.total_recipients || 0);
  const read = c.read_count || 0;
  const delivered = Math.max(0, (c.delivered_count || 0) - read);
  const sent = Math.max(0, (c.sent_count || 0) - (c.delivered_count || 0));
  const failed = c.failed_count || 0;
  const done = read + delivered + sent + failed;
  const pending = Math.max(0, (c.total_recipients || 0) - done);
  const pct = (n: number) => `${Math.min(100, (n / total) * 100)}%`;
  return { total: c.total_recipients || 0, read, delivered, sent, failed, pending, pct };
}

export function CampaignSegmentBar({ campaign, legend = false }: { campaign: CampaignItem; legend?: boolean }) {
  const s = campaignSegments(campaign);
  const label = `${s.read} okundu, ${s.delivered} iletildi, ${s.sent} gönderildi, ${s.failed} başarısız, ${s.pending} bekliyor`;
  return (
    <div>
      <div className="bs-seg" role="img" aria-label={label} title={label}>
        <i className="s-read" style={{ width: s.pct(s.read) }} />
        <i className="s-delivered" style={{ width: s.pct(s.delivered) }} />
        <i className="s-sent" style={{ width: s.pct(s.sent) }} />
        <i className="s-failed" style={{ width: s.pct(s.failed) }} />
      </div>
      {legend && (
        <div className="bs-seg-legend" title="Ayrık aşama dağılımı (üstteki KPI kartları kümülatiftir)">
          <span><i style={{ background: "#0e7490" }} />Okundu {s.read}</span>
          <span><i style={{ background: "#2563eb" }} />İletildi (okundu yok) {s.delivered}</span>
          <span><i style={{ background: "#93c5fd" }} />Teslim bekliyor {s.sent}</span>
          <span><i style={{ background: "#ef4444" }} />Başarısız {s.failed}</span>
          <span><i style={{ background: "#e2e8f0" }} />Kuyrukta {s.pending}</span>
        </div>
      )}
    </div>
  );
}

const STATUS_TONE: Record<string, { tone: string; label: string; live?: boolean }> = {
  DRAFT: { tone: "tone-muted", label: "Taslak" },
  CONFIRMED: { tone: "tone-blue", label: "Kuyruğa alınıyor", live: true },
  QUEUED: { tone: "tone-blue", label: "Kuyrukta", live: true },
  PROCESSING: { tone: "tone-blue", label: "Gönderiliyor", live: true },
  COMPLETED: { tone: "tone-ok", label: "Tamamlandı" },
  PARTIAL: { tone: "tone-warn", label: "Kısmi" },
  CANCELLED: { tone: "tone-muted", label: "İptal" },
  FAILED: { tone: "tone-bad", label: "Başarısız" },
};

export function CampaignStatusBadge({ status }: { status: string }) {
  const meta = STATUS_TONE[status] || { tone: "tone-muted", label: status };
  return <span className={`bs-badge ${meta.tone}${meta.live ? " is-live" : ""}`}>{meta.label}</span>;
}
