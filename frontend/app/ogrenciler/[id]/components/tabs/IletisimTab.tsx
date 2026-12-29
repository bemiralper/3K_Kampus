"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, MessageSquare, RefreshCw } from "lucide-react";
import {
  ConversationListItem,
  fetchConversations,
  formatMessageTime,
} from "@/lib/communication-api";
import WhatsAppChatButton from "@/components/communication/WhatsAppChatButton";
import { formatPhoneDisplay } from "../../utils";
import type { OgrenciVeli } from "../../types";

interface IletisimTabProps {
  ogrenciId: number;
  ogrenciAd?: string;
  ogrenciTelefon?: string | null;
  ogrenciWhatsappUygun?: boolean;
  veliler?: OgrenciVeli[];
}

function getInitials(label: string) {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toLocaleUpperCase("tr-TR");
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toLocaleUpperCase("tr-TR");
}

export default function IletisimTab({
  ogrenciId,
  ogrenciAd,
  ogrenciTelefon,
  ogrenciWhatsappUygun = true,
  veliler = [],
}: IletisimTabProps) {
  const pathname = usePathname();
  const chatBase = pathname.startsWith("/muhasebe")
    ? "/muhasebe/iletisim/sohbetler"
    : "/admin/iletisim/sohbetler";
  const [conversations, setConversations] = useState<ConversationListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchConversations({ ogrenci_id: ogrenciId });
      setConversations(data.conversations || []);
    } catch {
      setError("İletişim geçmişi yüklenemedi.");
    } finally {
      setLoading(false);
    }
  }, [ogrenciId]);

  useEffect(() => {
    load();
  }, [load]);

  const primaryVeli = veliler.find((v) => v.varsayilan) || veliler[0];
  const primaryVeliPhone = primaryVeli?.telefon || primaryVeli?.telefonlar?.[0]?.numara || null;

  return (
    <section className="ogd-panel-card" aria-label="İletişim geçmişi">
      <div className="ogd-panel-head">
        <div className="ogd-panel-title-wrap">
          <span className="ogd-panel-icon">
            <MessageSquare size={18} strokeWidth={2.1} />
          </span>
          <div>
            <h3 className="ogd-panel-title">
              İletişim Geçmişi
              <span className="ogd-count-badge">{conversations.length}</span>
            </h3>
            <p className="ogd-panel-sub">
              {ogrenciAd ? `${ogrenciAd} için WhatsApp sohbetleri ve bildirim akışı` : "WhatsApp sohbet geçmişi"}
            </p>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <button
            type="button"
            className="ogd-btn ogd-btn-icon"
            onClick={load}
            title="Yenile"
            aria-label="Sohbetleri yenile"
          >
            <RefreshCw size={15} strokeWidth={2.1} />
          </button>
          {ogrenciTelefon && ogrenciWhatsappUygun !== false && (
            <WhatsAppChatButton
              phone={ogrenciTelefon}
              ogrenciId={ogrenciId}
              contactLabel={ogrenciAd || "Öğrenci"}
              className="ogd-btn"
              title="Öğrenciye WhatsApp mesajı gönder"
              size={15}
              variant="pill"
              label="Öğrenciye Mesaj"
            />
          )}
          {primaryVeli && primaryVeliPhone && (
            <WhatsAppChatButton
              phone={primaryVeliPhone}
              ogrenciId={ogrenciId}
              veliId={primaryVeli.id}
              contactLabel={primaryVeli.tam_ad || `${primaryVeli.ad} ${primaryVeli.soyad}`.trim()}
              className="ogd-btn ogd-btn-primary"
              title="Veliye WhatsApp mesajı gönder"
              size={15}
              variant="pill"
              label="Veliye Mesaj"
            />
          )}
        </div>
      </div>

      <div className="ogd-panel-body">
        {loading ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "48px 20px", gap: 12 }}>
            <div className="ogd-spinner" />
            <span style={{ color: "var(--ogd-text-3)", fontSize: 13 }}>Konuşmalar yükleniyor...</span>
          </div>
        ) : error ? (
          <div className="empty-state">
            <p style={{ color: "var(--ogd-danger)", margin: 0 }}>{error}</p>
            <button type="button" className="ogd-btn" onClick={load}>
              Tekrar Dene
            </button>
          </div>
        ) : conversations.length === 0 ? (
          <div className="empty-state">
            <span className="ogd-panel-icon" style={{ width: 52, height: 52, borderRadius: 18 }}>
              <MessageSquare size={22} strokeWidth={1.8} />
            </span>
            <h4>Henüz konuşma yok</h4>
            <p style={{ margin: 0, maxWidth: 360, fontSize: 13.5 }}>
              Yukarıdaki butonlarla öğrenciye veya veliye doğrudan WhatsApp mesajı başlatabilirsiniz.
            </p>
          </div>
        ) : (
          <div className="ogd-conv-list">
            {conversations.map((conv) => {
              const unread = conv.unread_count_coach || 0;
              const name = conv.contact_name || formatPhoneDisplay(conv.contact_phone) || "Bilinmeyen Kişi";
              const cleanPreview = conv.last_message_preview
                ? conv.last_message_preview.replace(/\*([^*]+)\*/g, "$1")
                : "Mesaj önizlemesi yok";
              return (
                <Link
                  key={conv.id}
                  href={`${chatBase}?conversation=${conv.id}`}
                  className={`ogd-conv-row${unread > 0 ? " is-unread" : ""}`}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 13, minWidth: 0, flex: "1 1 260px" }}>
                    <div className="ogd-conv-avatar" aria-hidden>
                      {getInitials(name)}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span className="ogd-conv-name">{name}</span>
                        {conv.contact_phone && (
                          <span className="ogd-conv-phone ogd-mono">{formatPhoneDisplay(conv.contact_phone)}</span>
                        )}
                        {unread > 0 && (
                          <span className="ogd-conv-unread-badge">{unread} yeni</span>
                        )}
                      </div>
                      <span className="ogd-conv-preview">{cleanPreview}</span>
                    </div>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 12, flexShrink: 0 }}>
                    <span className="ogd-conv-time ogd-mono">
                      {formatMessageTime(conv.last_message_at)}
                    </span>
                    <span className="ogd-conv-cta" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                      Sohbete Git
                      <ArrowRight size={14} strokeWidth={2.2} />
                    </span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
