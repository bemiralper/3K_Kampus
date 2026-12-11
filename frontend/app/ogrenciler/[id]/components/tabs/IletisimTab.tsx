"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ConversationListItem,
  fetchConversations,
  formatMessageTime,
} from "@/lib/communication-api";
import WhatsAppChatButton from "@/components/communication/WhatsAppChatButton";
import type { OgrenciVeli } from "../../types";

interface IletisimTabProps {
  ogrenciId: number;
  ogrenciAd?: string;
  ogrenciTelefon?: string | null;
  veliler?: OgrenciVeli[];
}

export default function IletisimTab({
  ogrenciId,
  ogrenciAd,
  ogrenciTelefon,
  veliler = [],
}: IletisimTabProps) {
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
    <div className="tab-panel">
      <div className="card-modern">
        <div className="card-modern-header" style={{ flexWrap: "wrap", gap: 12 }}>
          <h3>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            {ogrenciAd ? `${ogrenciAd} — İletişim Geçmişi` : "WhatsApp İletişim"}
          </h3>

          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            {ogrenciTelefon && (
              <WhatsAppChatButton
                phone={ogrenciTelefon}
                ogrenciId={ogrenciId}
                contactLabel={ogrenciAd || "Öğrenci"}
                className="btn-modern btn-secondary btn-sm"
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
                className="btn-modern btn-primary btn-sm"
                title="Veliye WhatsApp mesajı gönder"
                size={15}
                variant="pill"
                label="Veliye Mesaj"
              />
            )}
          </div>
        </div>

        <div className="card-modern-body">
          {loading ? (
            <div style={{ display: "flex", flexDirection: "column", alignItems: "center", padding: "48px 20px", gap: 12 }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  border: "3px solid #e2e8f0",
                  borderTopColor: "#0262a7",
                  borderRadius: "50%",
                  animation: "spin 0.8s linear infinite",
                }}
              />
              <span style={{ color: "#64748b", fontSize: 13 }}>Konuşmalar yükleniyor...</span>
            </div>
          ) : error ? (
            <div style={{ textAlign: "center", padding: "36px 20px" }}>
              <p style={{ color: "#dc2626", fontSize: 14, margin: "0 0 12px" }}>{error}</p>
              <button type="button" className="btn-modern btn-secondary btn-sm" onClick={load}>
                Tekrar Dene
              </button>
            </div>
          ) : conversations.length === 0 ? (
            <div className="empty-state">
              <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" strokeWidth="1.5">
                <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
              </svg>
              <p>Bu öğrenci için kayıtlı konuşma bulunmuyor.</p>
              <span style={{ fontSize: 12.5, color: "#64748b" }}>
                Yukarıdaki butonlardan öğrenciye veya veliye doğrudan WhatsApp mesajı başlatabilirsiniz.
              </span>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {conversations.map((conv) => {
                const unread = conv.unread_count_coach || 0;
                return (
                  <Link
                    key={conv.id}
                    href={`/admin/iletisim/sohbetler?conversation=${conv.id}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 14,
                      flexWrap: "wrap",
                      padding: "14px 16px",
                      borderRadius: 12,
                      border: "1px solid #e2e8f0",
                      background: unread > 0 ? "#f0f9ff" : "#ffffff",
                      textDecoration: "none",
                      color: "inherit",
                      transition: "border-color 0.15s ease, box-shadow 0.15s ease",
                    }}
                  >
                    <div style={{ display: "flex", flexDirection: "column", gap: 3, minWidth: 0, flex: "1 1 240px" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <span style={{ fontWeight: 700, fontSize: 14, color: "#0f172a" }}>
                          {conv.contact_name || conv.contact_phone || "Bilinmeyen Kişi"}
                        </span>
                        {conv.contact_phone && (
                          <span style={{ fontSize: 12, color: "#64748b" }}>{conv.contact_phone}</span>
                        )}
                        {unread > 0 && (
                          <span
                            style={{
                              padding: "1px 8px",
                              borderRadius: 999,
                              fontSize: 11,
                              fontWeight: 700,
                              background: "#2563eb",
                              color: "#ffffff",
                            }}
                          >
                            {unread} okunmamış
                          </span>
                        )}
                      </div>
                      <span
                        style={{
                          fontSize: 13,
                          color: "#475569",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {conv.last_message_preview || "Mesaj önizlemesi yok"}
                      </span>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                      <span style={{ fontSize: 12, color: "#64748b", whiteSpace: "nowrap" }}>
                        {formatMessageTime(conv.last_message_at)}
                      </span>
                      <span style={{ fontSize: 12.5, fontWeight: 600, color: "#0262a7", whiteSpace: "nowrap" }}>
                        Sohbete Git →
                      </span>
                    </div>
                  </Link>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
