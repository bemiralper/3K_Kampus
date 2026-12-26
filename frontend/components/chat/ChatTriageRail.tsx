"use client";

import { useState } from "react";
import {
  Archive,
  CheckCheck,
  Clock3,
  Command,
  Inbox,
  Keyboard,
  MailCheck,
  MessageSquareDot,
  Pin,
  Plus,
  Star,
} from "lucide-react";

import type { ChatQuickFilter } from "@/lib/communication-api";

export interface TriageItem {
  id: ChatQuickFilter;
  label: string;
  shortLabel: string;
  icon: React.ReactNode;
}

export const TRIAGE_ITEMS: TriageItem[] = [
  { id: "all", label: "Tüm sohbetler", shortLabel: "Tümü", icon: <Inbox size={18} strokeWidth={1.85} /> },
  { id: "unread", label: "Okunmamış", shortLabel: "Okunmamış", icon: <MessageSquareDot size={18} strokeWidth={1.85} /> },
  { id: "awaiting_reply", label: "Cevap bekleyen", shortLabel: "Bekleyen", icon: <Clock3 size={18} strokeWidth={1.85} /> },
  { id: "pinned", label: "Sabitlenenler", shortLabel: "Sabitli", icon: <Pin size={18} strokeWidth={1.85} /> },
  { id: "read", label: "Okunmuş", shortLabel: "Okunmuş", icon: <MailCheck size={18} strokeWidth={1.85} /> },
  { id: "archived", label: "Arşiv", shortLabel: "Arşiv", icon: <Archive size={18} strokeWidth={1.85} /> },
];

interface Props {
  activeFilter: ChatQuickFilter;
  unreadConversations: number;
  onFilterChange: (next: ChatQuickFilter) => void;
  onNewChat: () => void;
  onOpenCommand: () => void;
  onOpenStarred: () => void;
  onMarkAllRead: () => void;
}

/**
 * İnce masaüstü Triage Rayı — filtre sekmelerinin kesilmesini kökten bitirir,
 * sık kullanılan aksiyonlara tek tıkla ve kısayollarla erişim sağlar.
 */
export function ChatTriageRail({
  activeFilter,
  unreadConversations,
  onFilterChange,
  onNewChat,
  onOpenCommand,
  onOpenStarred,
  onMarkAllRead,
}: Props) {
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  return (
    <nav className="cw-rail" aria-label="Sohbet görünümleri">
      <div className="cw-rail-top">
        <button
          type="button"
          className="cw-rail-compose"
          onClick={onNewChat}
          title="Yeni sohbet (N)"
          aria-label="Yeni sohbet"
        >
          <Plus size={20} strokeWidth={2.2} />
        </button>

        <div className="cw-rail-divider" aria-hidden="true" />

        <div className="cw-rail-group" role="tablist" aria-label="Hızlı filtreler" aria-orientation="vertical">
          {TRIAGE_ITEMS.map((item) => {
            const active = activeFilter === item.id;
            const showBadge = item.id === "unread" && unreadConversations > 0;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`cw-rail-btn${active ? " is-active" : ""}`}
                onClick={() => onFilterChange(item.id)}
                title={item.label}
                aria-label={showBadge ? `${item.label} (${unreadConversations})` : item.label}
              >
                {item.icon}
                {showBadge ? (
                  <span className="cw-rail-badge">
                    {unreadConversations > 99 ? "99+" : unreadConversations}
                  </span>
                ) : null}
                <span className="cw-rail-tooltip" aria-hidden="true">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="cw-rail-bottom">
        <button
          type="button"
          className="cw-rail-btn"
          onClick={onOpenCommand}
          title="Komut paleti (Ctrl+K)"
          aria-label="Komut paleti"
        >
          <Command size={17} strokeWidth={1.85} />
          <span className="cw-rail-tooltip" aria-hidden="true">Komut paleti · ⌘K</span>
        </button>
        <button
          type="button"
          className="cw-rail-btn"
          onClick={onOpenStarred}
          title="Yıldızlı mesajlar"
          aria-label="Yıldızlı mesajlar"
        >
          <Star size={17} strokeWidth={1.85} />
          <span className="cw-rail-tooltip" aria-hidden="true">Yıldızlı mesajlar</span>
        </button>
        <button
          type="button"
          className="cw-rail-btn"
          onClick={onMarkAllRead}
          title="Tümünü okundu yap"
          aria-label="Tümünü okundu yap"
        >
          <CheckCheck size={17} strokeWidth={1.85} />
          <span className="cw-rail-tooltip" aria-hidden="true">Tümünü okundu yap</span>
        </button>
        <div className="cw-rail-help-wrap">
          <button
            type="button"
            className={`cw-rail-btn${shortcutsOpen ? " is-active" : ""}`}
            onClick={() => setShortcutsOpen((v) => !v)}
            title="Klavye kısayolları"
            aria-label="Klavye kısayolları"
            aria-expanded={shortcutsOpen}
          >
            <Keyboard size={17} strokeWidth={1.85} />
          </button>
          {shortcutsOpen ? (
            <div className="cw-shortcuts-popover" role="dialog" aria-label="Klavye kısayolları">
              <div className="cw-shortcuts-head">
                <strong>Klavye kısayolları</strong>
                <button type="button" onClick={() => setShortcutsOpen(false)} aria-label="Kapat">×</button>
              </div>
              <dl className="cw-shortcuts-list">
                <div><dt><kbd>⌘K</kbd></dt><dd>Komut paleti</dd></div>
                <div><dt><kbd>/</kbd></dt><dd>Listede ara</dd></div>
                <div><dt><kbd>N</kbd></dt><dd>Yeni sohbet</dd></div>
                <div><dt><kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Sohbet değiştir</dd></div>
                <div><dt><kbd>I</kbd></dt><dd>Kişi paneli</dd></div>
                <div><dt><kbd>U</kbd></dt><dd>Okundu / okunmadı</dd></div>
                <div><dt><kbd>⌘F</kbd></dt><dd>Sohbette ara</dd></div>
              </dl>
            </div>
          ) : null}
        </div>
      </div>
    </nav>
  );
}
