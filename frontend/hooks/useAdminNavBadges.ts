"use client";

import { useCallback, useEffect, useState } from "react";
import { fetchKontrolBadge } from "@/lib/resources-api";
import { fetchNotificationSummary } from "@/lib/communication-api";
import { createCoalescedRefresh } from "@/lib/coalesced-refresh";

export const WA_UNREAD_EVENT = "lms:wa-unread-change";

/**
 * Yönetici portalı rozet sayıları — tek kaynaktan beslenir.
 * Header NotificationBell WA özetini çektiğinde `WA_UNREAD_EVENT` yayınlar;
 * böylece Sidebar + Topbar + BottomNav aynı sayıyı gösterir ve çift polling önlenir.
 */
export function useAdminNavBadges(pathname?: string | null) {
  const [homework, setHomework] = useState(0);
  const [messages, setMessages] = useState(0);

  const loadHomework = useCallback(async () => {
    try {
      const response = await fetchKontrolBadge();
      if (response.success && response.data) {
        setHomework(response.data.count);
      }
    } catch {
      /* geçici hata: rozet son bilinen değerde kalır */
    }
  }, []);

  const loadMessages = useCallback(async () => {
    try {
      const data = await fetchNotificationSummary({ cards: false });
      setMessages(data.unread_conversations ?? data.unread_count ?? 0);
    } catch {
      /* geçici hata */
    }
  }, []);

  useEffect(() => {
    void loadHomework();
    const interval = setInterval(loadHomework, 60_000);
    return () => clearInterval(interval);
  }, [pathname, loadHomework]);

  useEffect(() => {
    let receivedFromBell = false;
    const onBellUpdate = (e: Event) => {
      const detail = (e as CustomEvent<{ unread?: number }>).detail;
      if (typeof detail?.unread === "number") {
        receivedFromBell = true;
        setMessages(detail.unread);
      }
    };
    window.addEventListener(WA_UNREAD_EVENT, onBellUpdate);

    // İlk açılışta bell henüz yanıt dönmediyse bir kez yedek yükleme yap.
    const refresh = createCoalescedRefresh(loadMessages, 1500);
    const fallbackTimer = setTimeout(() => {
      if (!receivedFromBell) refresh();
    }, 2500);
    window.addEventListener("lms:notifications-refresh", refresh);

    return () => {
      clearTimeout(fallbackTimer);
      window.removeEventListener(WA_UNREAD_EVENT, onBellUpdate);
      window.removeEventListener("lms:notifications-refresh", refresh);
      refresh.cancel();
    };
  }, [loadMessages]);

  return { homework, messages };
}
