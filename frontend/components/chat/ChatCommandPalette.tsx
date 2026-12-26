"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Archive,
  Bell,
  BellOff,
  CheckCheck,
  Clock3,
  FileText,
  Inbox,
  Info,
  MailCheck,
  MessageSquareDot,
  Pin,
  Plus,
  Search,
  Star,
  UserCheck,
  UserPlus,
} from "lucide-react";

import type { ChatQuickFilter, ConversationListItem } from "@/lib/communication-api";
import { fetchChatConversations } from "@/lib/communication-api";

import { conversationSubtitle, conversationTitle, lineAccentInfo } from "./chat-utils";

interface CommandEntry {
  id: string;
  group: "Sohbetler" | "Aktif sohbet" | "Görünüm" | "Hızlı işlemler";
  label: string;
  meta?: string;
  icon: React.ReactNode;
  run: () => void;
}

interface Props {
  open: boolean;
  department?: string;
  conversations: ConversationListItem[];
  selected: ConversationListItem | null;
  onClose: () => void;
  onSelectConversation: (conv: ConversationListItem) => void;
  onFilterChange: (next: ChatQuickFilter) => void;
  onNewChat: () => void;
  onOpenStarred: () => void;
  onMarkAllRead: () => void;
  onToggleInfo: () => void;
  onOpenTemplates: () => void;
  onPin: (conv: ConversationListItem) => void;
  onMute: (conv: ConversationListItem) => void;
  onArchive: (conv: ConversationListItem) => void;
  onToggleRead: (conv: ConversationListItem) => void;
  onTransfer: () => void;
  onClaim: () => void;
  onResolve?: (conv: ConversationListItem) => void;
}

/**
 * Klavye odaklı komut paleti (Ctrl/Cmd + K).
 * Yalnızca gerçekten bağlı sohbetlere ve gerçek işlemlere erişim sunar.
 */
export function ChatCommandPalette({
  open,
  department,
  conversations,
  selected,
  onClose,
  onSelectConversation,
  onFilterChange,
  onNewChat,
  onOpenStarred,
  onMarkAllRead,
  onToggleInfo,
  onOpenTemplates,
  onPin,
  onMute,
  onArchive,
  onToggleRead,
  onTransfer,
  onClaim,
  onResolve,
}: Props) {
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [remoteResults, setRemoteResults] = useState<ConversationListItem[]>([]);
  const [searchingRemote, setSearchingRemote] = useState(false);
  const remoteSeqRef = useRef(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    setRemoteResults([]);
    setSearchingRemote(false);
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  // 2+ karakterde tüm sunucu arşivinde debounce'lu canlı sohbet araması
  useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      remoteSeqRef.current += 1;
      setRemoteResults([]);
      setSearchingRemote(false);
      return;
    }
    const seq = ++remoteSeqRef.current;
    setSearchingRemote(true);
    const timer = window.setTimeout(() => {
      fetchChatConversations({ search: trimmed, department, limit: 12 })
        .then((res) => {
          if (seq !== remoteSeqRef.current) return;
          setRemoteResults(res.conversations || []);
        })
        .catch(() => {
          if (seq === remoteSeqRef.current) setRemoteResults([]);
        })
        .finally(() => {
          if (seq === remoteSeqRef.current) setSearchingRemote(false);
        });
    }, 220);
    return () => window.clearTimeout(timer);
  }, [open, query, department]);

  const entries = useMemo<CommandEntry[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      onClose();
      fn();
    };

    const items: CommandEntry[] = [
      {
        id: "act-new",
        group: "Hızlı işlemler",
        label: "Yeni sohbet başlat",
        meta: "N",
        icon: <Plus size={16} />,
        run: closeAnd(onNewChat),
      },
      {
        id: "act-starred",
        group: "Hızlı işlemler",
        label: "Yıldızlı mesajları aç",
        icon: <Star size={16} />,
        run: closeAnd(onOpenStarred),
      },
      {
        id: "act-read-all",
        group: "Hızlı işlemler",
        label: "Tüm sohbetleri okundu yap",
        icon: <CheckCheck size={16} />,
        run: closeAnd(onMarkAllRead),
      },
    ];

    if (selected) {
      const unread = (selected.unread_count_coach || 0) > 0;
      if (onResolve && (selected.status === "NEEDS_SUPPORT" || selected.awaiting_reply)) {
        items.push({
          id: "cur-resolve",
          group: "Aktif sohbet",
          label: "Cevap gerekmiyor (Desteği kapat)",
          meta: conversationTitle(selected),
          icon: <CheckCheck size={16} />,
          run: closeAnd(() => onResolve(selected)),
        });
      }
      if (selected.can_claim) {
        items.push({
          id: "cur-claim",
          group: "Aktif sohbet",
          label: "Sohbeti üstlen",
          meta: conversationTitle(selected),
          icon: <UserCheck size={16} />,
          run: closeAnd(onClaim),
        });
      }
      items.push(
        {
          id: "cur-template",
          group: "Aktif sohbet",
          label: "Meta onaylı şablon gönder",
          meta: conversationTitle(selected),
          icon: <FileText size={16} />,
          run: closeAnd(onOpenTemplates),
        },
        {
          id: "cur-info",
          group: "Aktif sohbet",
          label: "Kişi ve öğrenci panelini aç / kapat",
          meta: "I",
          icon: <Info size={16} />,
          run: closeAnd(onToggleInfo),
        },
        {
          id: "cur-pin",
          group: "Aktif sohbet",
          label: selected.is_pinned ? "Sabitlemeyi kaldır" : "Sohbeti sabitle",
          icon: <Pin size={16} />,
          run: closeAnd(() => onPin(selected)),
        },
        {
          id: "cur-read",
          group: "Aktif sohbet",
          label: unread ? "Okundu işaretle" : "Okunmadı işaretle",
          meta: "U",
          icon: <MailCheck size={16} />,
          run: closeAnd(() => onToggleRead(selected)),
        },
        {
          id: "cur-mute",
          group: "Aktif sohbet",
          label: selected.is_muted ? "Bildirimleri aç" : "Bildirimleri kapat",
          icon: selected.is_muted ? <Bell size={16} /> : <BellOff size={16} />,
          run: closeAnd(() => onMute(selected)),
        },
        {
          id: "cur-transfer",
          group: "Aktif sohbet",
          label: "Başka personele ata",
          icon: <UserPlus size={16} />,
          run: closeAnd(onTransfer),
        },
        {
          id: "cur-archive",
          group: "Aktif sohbet",
          label: selected.status === "ARCHIVED" ? "Arşivden çıkar" : "Sohbeti arşivle",
          icon: <Archive size={16} />,
          run: closeAnd(() => onArchive(selected)),
        },
      );
    }

    items.push(
      { id: "flt-all", group: "Görünüm", label: "Tüm sohbetleri göster", icon: <Inbox size={16} />, run: closeAnd(() => onFilterChange("all")) },
      { id: "flt-unread", group: "Görünüm", label: "Okunmamış sohbetler", icon: <MessageSquareDot size={16} />, run: closeAnd(() => onFilterChange("unread")) },
      { id: "flt-await", group: "Görünüm", label: "Cevap bekleyenler", icon: <Clock3 size={16} />, run: closeAnd(() => onFilterChange("awaiting_reply")) },
      { id: "flt-pin", group: "Görünüm", label: "Sabitlenenler", icon: <Pin size={16} />, run: closeAnd(() => onFilterChange("pinned")) },
      { id: "flt-read", group: "Görünüm", label: "Okunmuş sohbetler", icon: <MailCheck size={16} />, run: closeAnd(() => onFilterChange("read")) },
      { id: "flt-arch", group: "Görünüm", label: "Arşiv", icon: <Archive size={16} />, run: closeAnd(() => onFilterChange("archived")) },
    );

    const seenConvIds = new Set<string>();
    const combinedConvs: ConversationListItem[] = [];
    for (const conv of [...remoteResults, ...conversations]) {
      if (seenConvIds.has(conv.id)) continue;
      seenConvIds.add(conv.id);
      combinedConvs.push(conv);
      if (combinedConvs.length >= 40) break;
    }

    combinedConvs.forEach((conv) => {
      const line = lineAccentInfo(conv);
      items.push({
        id: `conv-${conv.id}`,
        group: "Sohbetler",
        label: conversationTitle(conv),
        meta: [conversationSubtitle(conv), line.label].filter(Boolean).join(" · "),
        icon: <span className={`cw-cmd-dot is-${line.key}`} aria-hidden="true" />,
        run: closeAnd(() => onSelectConversation(conv)),
      });
    });

    return items;
  }, [
    conversations,
    remoteResults,
    onArchive,
    onClaim,
    onClose,
    onFilterChange,
    onMarkAllRead,
    onMute,
    onNewChat,
    onOpenStarred,
    onOpenTemplates,
    onPin,
    onSelectConversation,
    onToggleInfo,
    onToggleRead,
    onTransfer,
    onResolve,
    selected,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("tr");
    if (!q) return entries;
    const remoteIds = new Set(remoteResults.map((c) => `conv-${c.id}`));
    return entries.filter(
      (e) =>
        remoteIds.has(e.id) ||
        e.label.toLocaleLowerCase("tr").includes(q) ||
        (e.meta || "").toLocaleLowerCase("tr").includes(q) ||
        e.group.toLocaleLowerCase("tr").includes(q),
    );
  }, [entries, query, remoteResults]);

  useEffect(() => {
    setCursor(0);
  }, [query]);

  if (!open || typeof document === "undefined") return null;

  const grouped: Array<{ group: string; items: Array<{ entry: CommandEntry; flatIndex: number }> }> = [];
  const groupIdx = new Map<string, number>();
  filtered.forEach((entry, flatIndex) => {
    const at = groupIdx.get(entry.group);
    if (at == null) {
      groupIdx.set(entry.group, grouped.length);
      grouped.push({ group: entry.group, items: [{ entry, flatIndex }] });
    } else {
      grouped[at].items.push({ entry, flatIndex });
    }
  });

  return createPortal(
    <div
      className="cw-cmd-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cw-cmd-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Komut paleti"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            setCursor((c) => (filtered.length ? (c + 1) % filtered.length : 0));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setCursor((c) => (filtered.length ? (c - 1 + filtered.length) % filtered.length : 0));
          } else if (e.key === "Enter" && filtered[cursor]) {
            e.preventDefault();
            filtered[cursor].run();
          }
        }}
      >
        <div className="cw-cmd-input-row">
          <Search size={17} className="cw-cmd-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="cw-cmd-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Tüm arşivde kişi, telefon, mesaj veya işlem ara…"
            aria-label="Komut ara"
          />
          {searchingRemote ? <span className="cw-cmd-searching">Aranıyor…</span> : null}
          <kbd className="cw-cmd-esc">ESC</kbd>
        </div>

        <div className="cw-cmd-body" role="listbox">
          {filtered.length === 0 ? (
            <div className="cw-cmd-empty">“{query.trim()}” ile eşleşen komut veya sohbet yok.</div>
          ) : (
            grouped.map((sec) => (
              <div key={sec.group} className="cw-cmd-group">
                <div className="cw-cmd-group-label">{sec.group}</div>
                {sec.items.map(({ entry, flatIndex }) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="option"
                    aria-selected={flatIndex === cursor}
                    className={`cw-cmd-item${flatIndex === cursor ? " is-active" : ""}`}
                    onMouseEnter={() => setCursor(flatIndex)}
                    onClick={entry.run}
                  >
                    <span className="cw-cmd-icon">{entry.icon}</span>
                    <span className="cw-cmd-label">{entry.label}</span>
                    {entry.meta ? <span className="cw-cmd-meta">{entry.meta}</span> : null}
                  </button>
                ))}
              </div>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
