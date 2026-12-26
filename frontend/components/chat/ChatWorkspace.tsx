"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MessageSquareText, UploadCloud } from "lucide-react";

import { useCommunicationSSE } from "@/hooks/useCommunicationSSE";
import { useAuth } from "@/lib/contexts/AuthContext";
import {
  ChatContextData,
  ChatMessageSearchHit,
  ChatQuickFilter,
  ConversationListItem,
  DEPARTMENT_LABELS,
  InboxPortal,
  MessageItem,
  accountLabel,
  archiveConversation,
  claimConversation,
  conversationInboxPath,
  deleteConversation,
  deleteMessage,
  fetchChatConversation,
  fetchConversationContext,
  fetchTemplates,
  inboxPortalDepartment,
  markAllConversationsRead,
  markConversationRead,
  markConversationUnread,
  muteConversation,
  pinConversation,
  pinMessage,
  resolveConversation,
  searchMessagesInConversation,
  sendMessageReaction,
  starMessage,
} from "@/lib/communication-api";

import { conversationTitle, formatPhoneDisplay, messagePreview, sortConversations } from "./chat-utils";
import { ChatCommandPalette } from "./ChatCommandPalette";
import { ChatComposer, QuickReply } from "./ChatComposer";
import { ChatConfirmDialog, ConfirmState } from "./ChatDialog";
import {
  ForwardDialog,
  NewChatDialog,
  StarredDialog,
  TransferDialog,
} from "./ChatDialogs";
import { ChatHeader } from "./ChatHeader";
import { ChatInfoPanel } from "./ChatInfoPanel";
import { ChatSidebar } from "./ChatSidebar";
import { ChatTemplateSheet } from "./ChatTemplateSheet";
import { ChatTimeline } from "./ChatTimeline";
import { ChatTriageRail } from "./ChatTriageRail";
import { IconAlert, IconRefresh } from "./icons";
import { useChatConversations } from "./useChatConversations";
import { useChatThread } from "./useChatThread";
import { OpenConversationTarget, useOpenConversation } from "./useOpenConversation";

import "./chat.css";
import "./chat-v2.css";

/** Mobilde aynı anda tek ekran gösterilir. */
type MobilePane = "list" | "thread" | "info";

/** Okundu isteğinin tekrarını önleyen anahtar: yeni mesaj gelince değişir. */
function readKey(conv: ConversationListItem): string {
  return `${conv.id}:${conv.last_message_at ?? ""}:${conv.unread_count_coach || 0}`;
}

function isPageActive(): boolean {
  if (typeof document === "undefined") return true;
  return document.visibilityState === "visible" && document.hasFocus();
}

interface Props {
  portal: InboxPortal;
  initialConversationId?: string | null;
  /** `?filter=` ile gelen başlangıç hızlı filtresi (ör. iletişim panelinden). */
  initialFilter?: ChatQuickFilter | null;
  /** Öğrenci detay sayfası bağlantısı — portala göre değişir. */
  studentHref?: (studentId: number) => string;
  /**
   * `page`: tam sohbetler sayfası (liste + akış + bilgi paneli).
   * `drawer`: yalnızca tek sohbet akışı — öğrenci/veli/personel kartından açılan
   * yan panel. Liste, yeni sohbet ve liste kısayolları gösterilmez.
   */
  variant?: "page" | "drawer";
  /** Telefon numarasından açılacak sohbet (drawer kullanımı). */
  initialOpen?: OpenConversationTarget | null;
  /** Drawer kabuğunun kapatılması istendiğinde (mobil geri, sohbet silindi…). */
  onRequestClose?: () => void;
}

export function ChatWorkspace({
  portal,
  initialConversationId,
  initialFilter,
  studentHref,
  variant = "page",
  initialOpen,
  onRequestClose,
}: Props) {
  const isDrawer = variant === "drawer";
  const department = inboxPortalDepartment(portal);
  const list = useChatConversations({ department, initialQuick: initialFilter ?? undefined });
  const { user } = useAuth();
  const currentUserId = user?.id ?? null;

  const [selectedId, setSelectedId] = useState<string | null>(initialConversationId ?? null);
  const [mobilePane, setMobilePane] = useState<MobilePane>(
    initialConversationId || isDrawer ? "thread" : "list",
  );
  const [infoOpen, setInfoOpen] = useState(false);
  const infoTouchedRef = useRef(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [threadDragging, setThreadDragging] = useState(false);
  const threadDragDepthRef = useRef(0);
  const [droppedFile, setDroppedFile] = useState<{ file: File; seq: number } | null>(null);
  const [context, setContext] = useState<ChatContextData | null>(null);
  const [contextLoading, setContextLoading] = useState(false);
  /** Bağlamı yüklenmiş sohbetin kimliği — panel kapanıp açılınca tekrar istenmesin. */
  const contextForRef = useRef<string | null>(null);

  const [replyTo, setReplyTo] = useState<MessageItem | null>(null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [starredOpen, setStarredOpen] = useState(false);
  const [forwardMessageId, setForwardMessageId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [online, setOnline] = useState(true);
  const [pageActive, setPageActive] = useState(true);

  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<ChatMessageSearchHit[]>([]);
  const [searchCursor, setSearchCursor] = useState(0);
  const [jump, setJump] = useState<{ conversationId: string; messageId: string } | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);

  const listSearchRef = useRef<HTMLInputElement>(null);
  const threadSearchRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  /** Adresteki sohbet yalnızca ilk açılışta okunur. Sonraki boş seçim kullanıcının geri dönüşüdür. */
  const conversationFromUrlApplied = useRef(false);

  // Açık sohbet listeden bağımsız yaşar: okundu işaretlenince "Okunmamış"
  // filtresinden düşebilir, derin bağlantıyla gelen sohbet ise ilk sayfada ya
  // da portalın departmanında hiç olmayabilir. Her iki durumda da ekranda kalır.
  const [detached, setDetached] = useState<ConversationListItem | null>(null);
  const [detachedError, setDetachedError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialConversationId) return;
    setSelectedId(initialConversationId);
    setMobilePane("thread");
    setDetachedError(null);
  }, [initialConversationId]);

  // ── Telefondan sohbet açma (drawer) ──
  // Açılan sohbet listede olmayabilir; `detached` üzerinden ekranda tutulur.
  const opener = useOpenConversation({ target: isDrawer ? initialOpen : null, portal });
  useEffect(() => {
    if (!opener.conversation) return;
    setDetached(opener.conversation);
    setDetachedError(null);
    setSelectedId(opener.conversation.id);
    setMobilePane("thread");
  }, [opener.conversation]);

  const listSelected = useMemo(
    () => list.items.find((c) => c.id === selectedId) ?? null,
    [list.items, selectedId],
  );
  const selected = useMemo(
    () => listSelected ?? (detached?.id === selectedId ? detached : null),
    [listSelected, detached, selectedId],
  );

  useEffect(() => {
    if (listSelected) {
      setDetached(listSelected);
      setDetachedError(null);
    }
  }, [listSelected]);

  useEffect(() => {
    if (!selectedId || listSelected || detached?.id === selectedId) return;
    let cancelled = false;
    fetchChatConversation(selectedId)
      .then((conv) => {
        if (cancelled) return;
        setDetached(conv);
        setDetachedError(null);
      })
      .catch((err) => {
        if (cancelled) return;
        setDetachedError(err instanceof Error ? err.message : "Sohbet açılamadı.");
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, listSelected, detached?.id]);

  // Açık sohbet, filtre dışında kalsa bile listede görünür ve seçili kalır.
  const sidebarItems = useMemo(() => {
    const raw =
      selected && !listSelected ? sortConversations([selected, ...list.items]) : list.items;
    const seen = new Set<string>();
    return raw.filter((c) => {
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
  }, [selected, listSelected, list.items]);

  /** Satırı hem listede hem de listeden düşmüş açık sohbette günceller. */
  const applyConversation = useCallback(
    (conv: ConversationListItem) => {
      list.patchConversation(conv);
      setDetached((prev) => (prev && prev.id === conv.id ? { ...prev, ...conv } : prev));
    },
    [list.patchConversation],
  );

  const toastTimerRef = useRef<number | null>(null);
  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(
      () => setToast((current) => (current === message ? null : current)),
      3200,
    );
  }, []);
  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
  }, []);

  const thread = useChatThread({
    conversationId: selectedId,
    onSent: () => {
      setReplyTo(null);
      void list.reload({ silent: true });
    },
    onSessionClosed: () => {
      setTemplateOpen(true);
      showToast("24 saatlik pencere kapalı — onaylı şablon gerekiyor.");
    },
  });

  // ── Bağlantı durumu ──
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // ── Kullanıcı ekrana bakıyor mu (sekme görünür + pencere odakta) ──
  useEffect(() => {
    const update = () => setPageActive(isPageActive());
    update();
    document.addEventListener("visibilitychange", update);
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, []);

  // ── Adres çubuğunu seçili sohbetle eşitle (yenilemeden) ──
  // Drawer başka bir sayfanın (öğrenci detayı vb.) üstünde açılır; adresi bozmaz.
  useEffect(() => {
    if (typeof window === "undefined" || isDrawer) return;
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("conversation");
    // İlk karede seçim henüz yokken adresteki sohbeti silme; bildirim
    // bağlantısı aksi halde listeye düşüp kayboluyordu. Geri oku bundan
    // sonra seçimi boşaltınca aynı adres sohbeti yeniden açmasın.
    if (!conversationFromUrlApplied.current) {
      conversationFromUrlApplied.current = true;
      if (!selectedId && fromUrl) {
        setSelectedId(fromUrl);
        setMobilePane("thread");
        setDetachedError(null);
        return;
      }
    }
    if (selectedId) url.searchParams.set("conversation", selectedId);
    else url.searchParams.delete("conversation");
    const next = `${url.pathname}${url.search}`;
    const current = `${window.location.pathname}${window.location.search}`;
    if (next !== current) window.history.replaceState(null, "", url.toString());
  }, [selectedId, isDrawer]);

  // ── Canlı güncelleme ──
  // Satır istekleri dönerken liste değişmiş olabilir; güncel liste ref'ten okunur.
  const listItemsRef = useRef(list.items);
  listItemsRef.current = list.items;
  const onRealtime = useCallback(
    (payload?: { conversation_ids?: string[] }) => {
      const touched = payload?.conversation_ids;
      if (!touched || touched.length === 0) {
        // Hangi sohbetlerin değiştiği bilinmiyor (yoklama düşüşü vb.): tüm liste tazelenir.
        void list.reload({ silent: true });
      } else {
        // Yalnızca dokunulan satırlar çekilir; liste baştan yüklenmez.
        void Promise.allSettled(touched.map((id) => fetchChatConversation(id))).then((results) => {
          const rows = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
          if (!rows.length) return;
          const listIds = new Set(listItemsRef.current.map((c) => c.id));
          list.patchMany(rows.filter((c) => listIds.has(c.id)));
          // Listede olmayan ama açık olan sohbetin satırı (24 saat penceresi, başlık) tazelensin.
          const selectedRow = rows.find((c) => c.id === selectedId && !listIds.has(c.id));
          if (selectedRow) setDetached(selectedRow);
          // Listede olmayan bir sohbet bu portala aitse görünmesi için liste tazelenir;
          // başka departmanın veya arşivin değişikliği listeyi baştan yükletmez.
          const archivedView = list.filters.quick === "archived";
          const belongsHere = (c: ConversationListItem) =>
            (!department || !c.department || c.department === department) &&
            (c.status === "ARCHIVED") === archivedView;
          if (rows.some((c) => !listIds.has(c.id) && c.id !== selectedId && belongsHere(c))) {
            void list.reload({ silent: true });
          }
        });
      }
      if (!selectedId) return;
      if (!touched || touched.length === 0 || touched.includes(selectedId)) {
        // `after=` yanıtı durum değişikliklerini de içerir; ayrı durum tazelemesi gerekmez.
        void thread.refreshTail();
      }
    },
    [list, selectedId, thread, department],
  );

  useCommunicationSSE({
    onUpdate: onRealtime,
    onFallbackPoll: () => onRealtime(),
  });

  // ── Seçili sohbet değişti: yazma/arama durumunu sıfırla ──
  useEffect(() => {
    setContext(null);
    contextForRef.current = null;
    if (!selectedId) return;
    setReplyTo(null);
    setSearchOpen(false);
    setSearchQuery("");
    setSearchHits([]);
  }, [selectedId]);

  // ── Bağlam (öğrenci/veli bilgisi) yalnızca bilgi paneli açıkken yüklenir ──
  useEffect(() => {
    if (!selectedId || !infoOpen) return;
    // Aynı sohbet için zaten yüklendiyse panel her açılışta yeniden istenmez.
    if (contextForRef.current === selectedId) return;
    let cancelled = false;
    setContextLoading(true);
    fetchConversationContext(selectedId)
      .then((data) => {
        if (cancelled) return;
        setContext(data);
        contextForRef.current = selectedId;
      })
      .catch(() => {
        if (!cancelled) setContext(null);
      })
      .finally(() => {
        if (!cancelled) setContextLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, infoOpen]);

  // Okundu yalnızca kullanıcı sohbete bakarken işaretlenir; aynı durum için bir
  // kez istenir (yönetici okuyunca koç sayacı sıfırlanmadığından döngü oluşmasın).
  const readSentRef = useRef<string | null>(null);
  const selectedConvId = selected?.id ?? null;
  const selectedReadKey = selected ? readKey(selected) : null;
  const selectedUnread = (selected?.unread_count_coach || 0) > 0;
  useEffect(() => {
    if (!selectedConvId || !selectedReadKey || !selectedUnread || !pageActive) return;
    if (readSentRef.current === selectedReadKey) return;
    readSentRef.current = selectedReadKey;
    void markConversationRead(selectedConvId)
      .then(applyConversation)
      .catch(() => {
        if (readSentRef.current === selectedReadKey) readSentRef.current = null;
      });
  }, [selectedConvId, selectedReadKey, selectedUnread, pageActive, applyConversation]);

  // ── Hazır cevaplar ──
  useEffect(() => {
    fetchTemplates()
      .then((data) =>
        setQuickReplies(
          (data.templates || [])
            .filter((t) => t.is_active)
            .map((t) => ({
              id: t.id,
              name: t.name,
              body: t.body,
              category: t.category,
              categoryLabel: t.category_label || t.category,
            })),
        ),
      )
      .catch(() => setQuickReplies([]));
  }, []);

  // ── Sohbet içi arama ──
  useEffect(() => {
    if (!searchOpen || !selectedId || searchQuery.trim().length < 2) {
      setSearchHits([]);
      setSearchCursor(0);
      return;
    }
    let cancelled = false;
    const handle = setTimeout(() => {
      searchMessagesInConversation(selectedId, searchQuery.trim())
        .then((data) => {
          if (cancelled) return;
          setSearchHits(data.results);
          setSearchCursor(Math.max(0, data.results.length - 1));
        })
        .catch(() => {
          if (!cancelled) setSearchHits([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [searchOpen, searchQuery, selectedId]);

  // Yıldızlı mesajdan sohbete atlama: önce sohbet seçilir, ilk sayfa yüklendikten
  // sonra hedef mesajın etrafındaki pencere getirilir (iki istek yarışmasın diye).
  useEffect(() => {
    if (!jump) return;
    if (selectedId !== jump.conversationId) {
      setSelectedId(jump.conversationId);
      setMobilePane("thread");
      return;
    }
    if (thread.loading) return;
    const messageId = jump.messageId;
    setHighlightId(messageId);
    setJump(null);
    window.setTimeout(
      () => setHighlightId((current) => (current === messageId ? null : current)),
      4000,
    );
  }, [jump, selectedId, thread.loading]);

  const focusedMessageId = searchHits[searchCursor]?.id ?? highlightId;

  useEffect(() => {
    if (focusedMessageId) void thread.loadAround(focusedMessageId);
    // thread referansı her renderda değişiyor; yalnızca odak değişimini izliyoruz
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedMessageId]);

  const stepSearch = useCallback(
    (direction: 1 | -1) => {
      if (!searchHits.length) return;
      setSearchCursor((prev) => {
        const next = prev + direction;
        if (next < 0) return searchHits.length - 1;
        if (next >= searchHits.length) return 0;
        return next;
      });
    },
    [searchHits.length],
  );

  // ── Sohbet aksiyonları ──
  const selectConversation = useCallback((conv: ConversationListItem) => {
    setSelectedId(conv.id);
    setDetached(conv);
    setDetachedError(null);
    setMobilePane("thread");
  }, []);

  const togglePin = useCallback(
    async (conv: ConversationListItem) => {
      try {
        const updated = await pinConversation(conv.id, !conv.is_pinned);
        applyConversation(updated);
        showToast(updated.is_pinned ? "Sohbet sabitlendi." : "Sabitleme kaldırıldı.");
      } catch {
        showToast("İşlem tamamlanamadı.");
      }
    },
    [applyConversation, showToast],
  );

  const toggleMute = useCallback(
    async (conv: ConversationListItem) => {
      try {
        const updated = await muteConversation(conv.id, !conv.is_muted);
        applyConversation(updated);
        showToast(updated.is_muted ? "Bildirimler kapatıldı." : "Bildirimler açıldı.");
      } catch {
        showToast("İşlem tamamlanamadı.");
      }
    },
    [applyConversation, showToast],
  );

  const toggleArchive = useCallback(
    (conv: ConversationListItem) => {
      const archiving = conv.status !== "ARCHIVED";
      const run = async () => {
        try {
          const updated = await archiveConversation(conv.id, archiving);
          if (archiving && list.filters.quick !== "archived") {
            list.removeConversation(conv.id);
            // Drawer'da tek sohbet var; arşivlense de ekranda kalır.
            if (selectedId === conv.id && !isDrawer) {
              setSelectedId(null);
              setDetached(null);
            } else if (isDrawer) {
              setDetached((prev) => (prev && prev.id === conv.id ? { ...prev, ...updated } : prev));
            }
          } else {
            applyConversation(updated);
          }
          showToast(archiving ? "Sohbet arşivlendi." : "Sohbet arşivden çıkarıldı.");
        } catch {
          showToast("İşlem tamamlanamadı.");
        }
      };
      if (archiving) {
        setConfirm({
          title: "Sohbeti arşivle",
          description: `${conversationTitle(conv)} sohbeti arşive taşınacak. Yeni mesaj geldiğinde tekrar görünür.`,
          confirmLabel: "Arşivle",
          onConfirm: () => void run(),
        });
      } else {
        void run();
      }
    },
    [applyConversation, list, selectedId, showToast, isDrawer],
  );

  const toggleRead = useCallback(
    async (conv: ConversationListItem) => {
      try {
        const unread = (conv.unread_count_coach || 0) > 0;
        const updated = unread
          ? await markConversationRead(conv.id)
          : await markConversationUnread(conv.id);
        // Açık kalan sohbet "okunmadı" yapılınca hemen yeniden okundu sayılmasın.
        if (!unread) readSentRef.current = readKey(updated);
        applyConversation(updated);
        if (!unread && selectedId === conv.id && !isDrawer) {
          setSelectedId(null);
          setDetached(null);
        }
      } catch {
        showToast("İşlem tamamlanamadı.");
      }
    },
    [applyConversation, selectedId, showToast, isDrawer],
  );

  const removeConversation = useCallback(
    (conv: ConversationListItem) => {
      setConfirm({
        title: "Sohbeti sil",
        description: `${conversationTitle(conv)} sohbeti listenizden kaldırılacak. Mesaj geçmişi kayıt amacıyla saklanır ancak sohbet ekranında görünmez.`,
        confirmLabel: "Sil",
        danger: true,
        onConfirm: () => {
          void deleteConversation(conv.id)
            .then(() => {
              list.removeConversation(conv.id);
              if (selectedId === conv.id) {
                setSelectedId(null);
                setDetached(null);
                if (isDrawer) onRequestClose?.();
                else setMobilePane("list");
              }
              showToast("Sohbet silindi.");
            })
            .catch(() => showToast("Sohbet silinemedi."));
        },
      });
    },
    [list, selectedId, showToast, isDrawer, onRequestClose],
  );

  const claim = useCallback(async () => {
    if (!selected) return;
    try {
      const updated = await claimConversation(selected.id, selected.claim_version);
      applyConversation(updated);
      showToast("Sohbeti üstlendiniz.");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Sohbet üstlenilemedi.");
    }
  }, [selected, applyConversation, showToast]);

  const resolveSupport = useCallback(
    async (conv: ConversationListItem) => {
      try {
        const updated = await resolveConversation(conv.id);
        applyConversation(updated);
        showToast("Destek / bekleme durumu kapatıldı.");
        void list.reload({ silent: true });
      } catch (err) {
        showToast(err instanceof Error ? err.message : "İşlem tamamlanamadı.");
      }
    },
    [applyConversation, list, showToast],
  );

  const markAllRead = useCallback(() => {
    setConfirm({
      title: "Tümünü okundu yap",
      description: "Bu ekrandaki tüm okunmamış sohbetler (filtreden bağımsız) okundu olarak işaretlenecek.",
      confirmLabel: "Okundu yap",
      onConfirm: () => {
        void markAllConversationsRead(department)
          .then((res) => {
            showToast(
              res.counters_reset === false
                ? `${res.updated} sohbetin bildirimi kapatıldı. Yönetici görüntülemesi koçların okunmamış sayısını değiştirmez.`
                : `${res.updated} sohbet okundu olarak işaretlendi.`,
            );
            void list.reload({ silent: true });
          })
          .catch(() => showToast("İşlem tamamlanamadı."));
      },
    });
  }, [list, showToast, department]);

  // ── Mesaj aksiyonları ──
  const messageActions = useMemo(
    () => ({
      onReply: (message: MessageItem) => setReplyTo(message),
      onForward: (message: MessageItem) => setForwardMessageId(message.id),
      onCopy: (message: MessageItem) => {
        void navigator.clipboard
          ?.writeText(messagePreview(message))
          .then(() => showToast("Mesaj kopyalandı."))
          .catch(() => showToast("Kopyalanamadı."));
      },
      onPin: (message: MessageItem) => {
        if (!selectedId) return;
        void pinMessage(selectedId, message.id, !message.is_pinned)
          .then((updated) => {
            thread.applyPin(updated);
            showToast(updated.is_pinned ? "Mesaj sabitlendi." : "Sabitleme kaldırıldı.");
          })
          .catch(() => showToast("İşlem tamamlanamadı."));
      },
      onStar: (message: MessageItem) => {
        if (!selectedId) return;
        void starMessage(selectedId, message.id, !message.is_starred)
          .then((updated) => {
            thread.patchMessage(updated);
            showToast(updated.is_starred ? "Mesaj yıldızlandı." : "Yıldız kaldırıldı.");
          })
          .catch(() => showToast("İşlem tamamlanamadı."));
      },
      onDelete: (message: MessageItem) => {
        if (!selectedId) return;
        setConfirm({
          title: "Mesajı sil",
          description:
            "Mesaj bu ekrandan kaldırılacak. WhatsApp tarafında karşı taraftan silinmez.",
          confirmLabel: "Sil",
          danger: true,
          onConfirm: () => {
            void deleteMessage(selectedId, message.id)
              .then(() => {
                thread.dropMessage(message.id);
                showToast("Mesaj silindi.");
              })
              .catch(() => showToast("Mesaj silinemedi."));
          },
        });
      },
      onReact: (message: MessageItem, emoji: string) => {
        if (!selectedId) return;
        void sendMessageReaction(selectedId, message.id, emoji)
          .then(() => thread.refreshStatuses())
          .catch(() => showToast("Tepki gönderilemedi."));
      },
    }),
    [selectedId, thread, showToast],
  );

  // ── Klavye kısayolları ──
  // Bir pencere/sayfa (şablon, yeni sohbet, atama, yıldızlılar, iletme, onay) açıkken
  // tek tuş kısayolları çalışmaz; aksi halde arkadaki ekranda istenmeyen işlem tetiklenir.
  // Arka plan sekme başlığında sessiz okunmamış sayısı (mevcut bildirim sesine dokunmaz).
  const baseTitleRef = useRef<string | null>(null);
  useEffect(() => {
    if (isDrawer || typeof document === "undefined") return;
    if (baseTitleRef.current === null) {
      baseTitleRef.current = document.title.replace(/^\(\d+\)\s*/, "") || "Sohbetler | 3K Kampüs";
    }
    const base = baseTitleRef.current;
    document.title = list.unreadConversations > 0 ? `(${list.unreadConversations}) ${base}` : base;
    return () => {
      if (baseTitleRef.current) document.title = baseTitleRef.current;
    };
  }, [isDrawer, list.unreadConversations]);

  // Ultra-geniş masaüstünde (≥1580px) bir sohbet açıldığında sağ Context Rail otomatik görünür.
  // 1440px ve altında orta mesaj alanı ferah kalsın diye kullanıcı `Bilgi` (I) ile açar.
  useEffect(() => {
    if (isDrawer || !selectedId || infoTouchedRef.current) return;
    if (typeof window !== "undefined" && window.innerWidth >= 1580) {
      setInfoOpen(true);
    }
  }, [isDrawer, selectedId]);

  const dialogOpen =
    commandOpen ||
    templateOpen ||
    newChatOpen ||
    transferOpen ||
    starredOpen ||
    !!forwardMessageId ||
    !!confirm;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialogOpen) return;
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f" && selectedId) {
        e.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (isDrawer) {
        // Drawer'da liste yok: yalnızca sohbet içi arama ve Escape çalışır.
        // Escape önce arama/bilgi panelini kapatır; kabuk (provider) ancak bunlar
        // kapalıyken `defaultPrevented` olmayan Escape ile kendini kapatır.
        if (e.key === "Escape" && (searchOpen || infoOpen)) {
          e.preventDefault();
          if (searchOpen) setSearchOpen(false);
          else setInfoOpen(false);
        }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandOpen(true);
        return;
      }
      if (typing) return;
      if (e.key === "/") {
        e.preventDefault();
        listSearchRef.current?.focus();
        return;
      }
      if (e.key.toLowerCase() === "n") {
        e.preventDefault();
        setNewChatOpen(true);
        return;
      }
      if (e.key.toLowerCase() === "i" && selected) {
        e.preventDefault();
        infoTouchedRef.current = true;
        setInfoOpen((v) => !v);
        return;
      }
      if (e.key.toLowerCase() === "u" && selected) {
        e.preventDefault();
        void toggleRead(selected);
        return;
      }
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && sidebarItems.length) {
        e.preventDefault();
        const index = sidebarItems.findIndex((c) => c.id === selectedId);
        const next = e.key === "ArrowDown" ? index + 1 : index - 1;
        const target2 = sidebarItems[Math.min(Math.max(0, next), sidebarItems.length - 1)];
        if (target2) selectConversation(target2);
        return;
      }
      if (e.key === "Escape") {
        if (searchOpen) setSearchOpen(false);
        else if (infoOpen) setInfoOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    dialogOpen,
    isDrawer,
    selectedId,
    selected,
    sidebarItems,
    searchOpen,
    infoOpen,
    toggleRead,
    selectConversation,
  ]);

  const composerDisabled = !selected;

  const drawerAccountOptions = opener.accounts.map((acc) => {
    const dept = acc.department
      ? DEPARTMENT_LABELS[String(acc.department)] || String(acc.department)
      : "";
    return {
      id: acc.id,
      label: `${accountLabel(acc)}${dept ? ` — ${dept}` : ""}`,
    };
  });

  // Yalnızca sohbet henüz yüklenmediyse / hata varsa minimal üst başlık gösterilir;
  // sohbet açılınca tüm kontroller tek birleşik `ChatHeader` içine gömülür.
  const drawerFallbackBar = isDrawer && !selected ? (
    <header className="chat-drawer-head">
      <div className="chat-drawer-title">
        <h2>{initialOpen?.contactLabel || "WhatsApp"}</h2>
        {initialOpen?.phone ? (
          <span className="chat-drawer-phone">{formatPhoneDisplay(initialOpen.phone)}</span>
        ) : null}
      </div>
      <button
        type="button"
        className="chat-dh-close"
        onClick={() => onRequestClose?.()}
        aria-label="Kapat"
      >
        ×
      </button>
    </header>
  ) : null;

  const drawerOpening = isDrawer && opener.opening;
  const drawerError = isDrawer && !opener.opening ? opener.error : null;

  return (
    <div
      className={`chat-workspace chat-workspace--${variant} pane-${mobilePane}${
        infoOpen ? " info-open" : ""
      }`}
      data-portal={portal}
    >
      {!online ? (
        <div className="chat-offline-bar">
          <IconAlert size={16} />
          İnternet bağlantısı yok. Mesajlar bağlantı geri geldiğinde gönderilebilir.
        </div>
      ) : null}

      {drawerFallbackBar}

      <div className="chat-panes">
        {!isDrawer ? (
          <ChatTriageRail
            activeFilter={list.filters.quick}
            unreadConversations={list.unreadConversations}
            onFilterChange={(quick) => list.setFilters({ ...list.filters, quick })}
            onNewChat={() => setNewChatOpen(true)}
            onOpenCommand={() => setCommandOpen(true)}
            onOpenStarred={() => setStarredOpen(true)}
            onMarkAllRead={markAllRead}
          />
        ) : null}

        {!isDrawer ? (
          <ChatSidebar
            items={sidebarItems}
            selectedId={selectedId}
            loading={list.loading}
            loadingMore={list.loadingMore}
            hasMore={list.hasMore}
            error={list.error}
            total={list.total}
            unreadConversations={list.unreadConversations}
            filters={list.filters}
            showDepartmentFilter={!department && !isDrawer}
            onFiltersChange={list.setFilters}
            onSelect={selectConversation}
            onLoadMore={list.loadMore}
            onNewChat={() => setNewChatOpen(true)}
            onOpenCommand={() => setCommandOpen(true)}
            onMarkAllRead={markAllRead}
            onOpenStarred={() => setStarredOpen(true)}
            actions={{
              onPin: togglePin,
              onMute: toggleMute,
              onArchive: toggleArchive,
              onToggleRead: toggleRead,
              onDelete: removeConversation,
              onResolve: (c) => void resolveSupport(c),
            }}
            searchInputRef={listSearchRef}
          />
        ) : null}

        <section
          className={`chat-main${threadDragging ? " is-file-dragging" : ""}`}
          aria-label="Mesajlaşma"
          onDragEnter={(e) => {
            if (!selected || selected.session?.is_open === false) return;
            if (!e.dataTransfer?.types?.includes("Files")) return;
            e.preventDefault();
            threadDragDepthRef.current += 1;
            setThreadDragging(true);
          }}
          onDragOver={(e) => {
            if (!selected || selected.session?.is_open === false) return;
            if (!e.dataTransfer?.types?.includes("Files")) return;
            e.preventDefault();
          }}
          onDragLeave={() => {
            if (threadDragDepthRef.current <= 0) return;
            threadDragDepthRef.current -= 1;
            if (threadDragDepthRef.current === 0) setThreadDragging(false);
          }}
          onDrop={(e) => {
            if (!selected || selected.session?.is_open === false) return;
            const file = e.dataTransfer?.files?.[0];
            threadDragDepthRef.current = 0;
            setThreadDragging(false);
            if (!file) return;
            e.preventDefault();
            setDroppedFile((prev) => ({ file, seq: (prev?.seq ?? 0) + 1 }));
          }}
        >
          {threadDragging ? (
            <div className="cw-drop-overlay" aria-hidden="true">
              <UploadCloud size={36} strokeWidth={1.75} />
              <strong>Dosyayı eklemek için bırakın</strong>
              <span>Gönderimden önce mesajınızı düzenleyip onaylayabilirsiniz</span>
            </div>
          ) : null}
          {!selected ? (
            <div className="chat-placeholder">
              <div className="cw-placeholder-icon" aria-hidden="true">
                <MessageSquareText size={28} strokeWidth={1.75} />
              </div>
              {drawerError ? (
                <>
                  <p className="chat-placeholder-title">Konuşma açılamadı</p>
                  <p className="chat-placeholder-text">{drawerError}</p>
                </>
              ) : drawerOpening || (isDrawer && initialOpen?.phone) ? (
                <p className="chat-placeholder-text">Konuşma açılıyor…</p>
              ) : selectedId && detachedError ? (
                <>
                  <p className="chat-placeholder-title">Sohbet açılamadı</p>
                  <p className="chat-placeholder-text">{detachedError}</p>
                </>
              ) : selectedId ? (
                <p className="chat-placeholder-text">Sohbet açılıyor…</p>
              ) : (
                <>
                  <p className="chat-placeholder-title">Sohbet seçilmedi</p>
                  <p className="chat-placeholder-text">
                    Listeden bir konuşma seçin ya da <kbd>⌘K</kbd> ile komut paletini açın.
                    Hızlı arama <kbd>/</kbd>, yeni sohbet <kbd>N</kbd>.
                  </p>
                </>
              )}
            </div>
          ) : (
            <>
              <ChatHeader
                conversation={selected}
                context={context}
                infoOpen={infoOpen}
                searchOpen={searchOpen}
                searchQuery={searchQuery}
                searchResultCount={searchHits.length}
                searchCursor={searchCursor}
                onToggleInfo={() => {
                  infoTouchedRef.current = true;
                  setInfoOpen((v) => !v);
                  setMobilePane((pane) => (pane === "info" ? "thread" : "info"));
                }}
                onToggleSearch={() => {
                  setSearchOpen((v) => !v);
                  setSearchQuery("");
                }}
                onSearchChange={setSearchQuery}
                onSearchStep={stepSearch}
                onBack={() => {
                  if (isDrawer) {
                    onRequestClose?.();
                    return;
                  }
                  setMobilePane("list");
                  setSelectedId(null);
                }}
                actions={{
                  onPin: () => togglePin(selected),
                  onMute: () => toggleMute(selected),
                  onArchive: () => toggleArchive(selected),
                  onMarkUnread: () => toggleRead(selected),
                  onDelete: () => removeConversation(selected),
                  onTransfer: () => setTransferOpen(true),
                  onClaim: claim,
                  onResolve: () => void resolveSupport(selected),
                }}
                searchRef={threadSearchRef}
                drawerChrome={
                  isDrawer
                    ? {
                        fullscreenHref: conversationInboxPath(selected.id, portal),
                        onClose: () => onRequestClose?.(),
                        accounts: drawerAccountOptions,
                        accountId: opener.accountId,
                        onAccountChange: opener.setAccountId,
                        opening: opener.opening,
                        error: opener.error,
                      }
                    : undefined
                }
              />

              <ChatTimeline
                key={`timeline-${selected.id}`}
                messages={thread.messages}
                pinnedMessage={thread.pinnedMessage}
                pending={thread.pending}
                loading={thread.loading}
                loadingOlder={thread.loadingOlder}
                hasMore={thread.hasMore}
                error={thread.error}
                searchQuery={searchOpen ? searchQuery : ""}
                focusedMessageId={focusedMessageId}
                actions={messageActions}
                canModerate={selected.can_moderate !== false}
                currentUserId={currentUserId}
                onLoadOlder={thread.loadOlder}
                onRetryPending={thread.retryPending}
                onDiscardPending={thread.discardPending}
                onResendFailed={(message) => {
                  void thread.retryFailed(message.id).catch((err) => {
                    showToast(err instanceof Error ? err.message : "Mesaj yeniden gönderilemedi.");
                  });
                }}
                onJumpToMessage={(messageId) =>
                  selectedId && setJump({ conversationId: selectedId, messageId })
                }
              />

              {thread.error ? (
                <button
                  type="button"
                  className="chat-retry-bar"
                  onClick={() => void thread.reload()}
                >
                  <IconRefresh size={16} /> Yeniden dene
                </button>
              ) : null}

              <ChatComposer
                key={`composer-${selected.id}`}
                session={selected.session}
                replyTo={replyTo}
                sending={thread.sending}
                disabled={composerDisabled}
                quickReplies={quickReplies}
                droppedFile={droppedFile}
                onSend={(text, file) =>
                  thread.send(text, { file, replyToId: replyTo?.id })
                }
                onCancelReply={() => setReplyTo(null)}
                onOpenTemplates={() => setTemplateOpen(true)}
                onUseQuickReply={() => composerRef.current?.focus()}
                composerRef={composerRef}
              />
            </>
          )}
        </section>

        {selected && infoOpen ? (
          <ChatInfoPanel
            conversation={selected}
            context={context}
            loading={contextLoading}
            messages={thread.messages}
            studentHref={studentHref}
            onClose={() => {
              setInfoOpen(false);
              setMobilePane("thread");
            }}
            onTransfer={() => setTransferOpen(true)}
            onConversationPatched={applyConversation}
          />
        ) : null}
      </div>

      {toast ? <div className="chat-toast">{toast}</div> : null}

      <ChatTemplateSheet
        open={templateOpen}
        conversationId={selectedId}
        // Drawer'da alıcı türü açan karttan bilinir (veli sekmesi → VELI); eski pencereyle aynı.
        contactType={
          isDrawer
            ? initialOpen?.veliId
              ? "VELI"
              : initialOpen?.ogrenciId
                ? "OGRENCI"
                : selected?.contact_type
            : undefined
        }
        replyToId={replyTo?.id}
        onClose={() => setTemplateOpen(false)}
        onSent={(sentConvId) => {
          showToast("Şablon gönderildi.");
          if (selected && (!sentConvId || sentConvId === selected.id)) {
            applyConversation({
              ...selected,
              awaiting_reply: false,
              status: selected.status === "ARCHIVED" ? "ARCHIVED" : "REPLIED",
              first_unanswered_at: null,
            });
            setReplyTo(null);
            void thread.refreshTail();
          }
          void list.reload({ silent: true });
        }}
      />

      <NewChatDialog
        open={newChatOpen && !isDrawer}
        department={department}
        onClose={() => setNewChatOpen(false)}
        onOpened={(conv) => {
          void list.reload({ silent: true });
          setSelectedId(conv.id);
          setMobilePane("thread");
        }}
      />

      <ForwardDialog
        open={!!forwardMessageId}
        sourceConversationId={selectedId}
        messageId={forwardMessageId}
        conversations={list.items}
        onClose={() => setForwardMessageId(null)}
        onDone={(message) => {
          showToast(message);
          void list.reload({ silent: true });
        }}
      />

      <TransferDialog
        open={transferOpen}
        conversation={selected}
        onClose={() => setTransferOpen(false)}
        onTransferred={(conv, message) => {
          applyConversation(conv);
          showToast(message);
        }}
      />

      <StarredDialog
        open={starredOpen}
        onClose={() => setStarredOpen(false)}
        onJump={(conversationId, messageId) => setJump({ conversationId, messageId })}
      />

      <ChatConfirmDialog state={confirm} onClose={() => setConfirm(null)} />

      {!isDrawer ? (
        <ChatCommandPalette
          open={commandOpen}
          department={department || list.filters.department || undefined}
          conversations={sidebarItems}
          selected={selected}
          onClose={() => setCommandOpen(false)}
          onSelectConversation={selectConversation}
          onFilterChange={(quick) => list.setFilters({ ...list.filters, quick })}
          onNewChat={() => setNewChatOpen(true)}
          onOpenStarred={() => setStarredOpen(true)}
          onMarkAllRead={markAllRead}
          onToggleInfo={() => {
            infoTouchedRef.current = true;
            setInfoOpen((v) => !v);
          }}
          onOpenTemplates={() => setTemplateOpen(true)}
          onPin={(c) => void togglePin(c)}
          onMute={(c) => void toggleMute(c)}
          onArchive={(c) => toggleArchive(c)}
          onToggleRead={(c) => void toggleRead(c)}
          onTransfer={() => setTransferOpen(true)}
          onClaim={() => void claim()}
          onResolve={(c) => void resolveSupport(c)}
        />
      ) : null}
    </div>
  );
}
