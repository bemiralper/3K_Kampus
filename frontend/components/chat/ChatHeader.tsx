"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Maximize2, X } from "lucide-react";

import type { ChatContextData, ConversationListItem } from "@/lib/communication-api";

import {
  CONTACT_KIND_LABELS,
  conversationSubtitle,
  conversationTitle,
  formatPhoneDisplay,
  lineAccentInfo,
  waitingLabel,
} from "./chat-utils";
import { ChatMenu, ChatMenuItem, anchorFromEvent } from "./ChatMenu";
import { Avatar } from "./ChatSidebar";
import {
  IconArchive,
  IconBack,
  IconBell,
  IconBellOff,
  IconCheck,
  IconChevronDown,
  IconChevronUp,
  IconClose,
  IconInfo,
  IconMore,
  IconPin,
  IconSearch,
  IconTransfer,
  IconTrash,
  IconUser,
} from "./icons";

export interface HeaderActions {
  onPin: () => void;
  onMute: () => void;
  onArchive: () => void;
  onMarkUnread: () => void;
  onDelete: () => void;
  onTransfer: () => void;
  onClaim: () => void;
  onResolve?: () => void;
}

export interface DrawerAccountOption {
  id: string;
  label: string;
}

export interface DrawerHeaderChrome {
  fullscreenHref?: string;
  onClose: () => void;
  accounts?: DrawerAccountOption[];
  accountId?: string;
  onAccountChange?: (id: string) => void;
  opening?: boolean;
  error?: string | null;
}

interface Props {
  conversation: ConversationListItem;
  context: ChatContextData | null;
  infoOpen: boolean;
  searchOpen: boolean;
  searchQuery: string;
  searchResultCount: number;
  searchCursor: number;
  onToggleInfo: () => void;
  onToggleSearch: () => void;
  onSearchChange: (value: string) => void;
  onSearchStep: (direction: 1 | -1) => void;
  onBack: () => void;
  actions: HeaderActions;
  searchRef?: React.RefObject<HTMLInputElement>;
  drawerChrome?: DrawerHeaderChrome;
}

export function ChatHeader({
  conversation,
  context,
  infoOpen,
  searchOpen,
  searchQuery,
  searchResultCount,
  searchCursor,
  onToggleInfo,
  onToggleSearch,
  onSearchChange,
  onSearchStep,
  onBack,
  actions,
  searchRef,
  drawerChrome,
}: Props) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const localSearchRef = useRef<HTMLInputElement>(null);
  const inputRef = searchRef ?? localSearchRef;

  useEffect(() => {
    if (searchOpen) inputRef.current?.focus();
  }, [searchOpen, inputRef]);

  const title = conversationTitle(conversation);
  const student = context?.ogrenci;
  const waiting = waitingLabel(conversation.sla?.waiting_seconds);
  const line = lineAccentInfo(conversation);
  const roleLabel =
    conversation.contact_kind && conversation.contact_kind !== "diger"
      ? CONTACT_KIND_LABELS[conversation.contact_kind]
      : null;
  const formattedPhone = formatPhoneDisplay(conversation.contact_phone);

  const facts: string[] = [];
  if (student?.ad_soyad && student.ad_soyad !== title) facts.push(student.ad_soyad);
  if (student?.sinif || student?.sinif_seviyesi) {
    facts.push(student.sinif || student.sinif_seviyesi);
  }
  if (student?.sube) facts.push(student.sube);
  if (student?.koc) facts.push(`Koç: ${student.koc}`);
  if (!student && !drawerChrome) {
    const subtitle = conversationSubtitle(conversation);
    if (subtitle) facts.push(subtitle);
  }
  if (formattedPhone) facts.push(formattedPhone);

  const menuItems: ChatMenuItem[] = [
    {
      id: "search-in-thread",
      label: "Bu sohbette ara",
      icon: <IconSearch size={16} />,
      onSelect: onToggleSearch,
    },
    {
      id: "toggle-info",
      label: infoOpen ? "Sohbet bilgilerini kapat" : "Sohbet bilgileri",
      icon: <IconInfo size={16} />,
      onSelect: onToggleInfo,
    },
    ...(actions.onResolve && (conversation.status === "NEEDS_SUPPORT" || conversation.awaiting_reply)
      ? [
          {
            id: "resolve",
            label: "Cevap gerekmiyor (Desteği kapat)",
            icon: <IconCheck size={16} />,
            onSelect: actions.onResolve,
          },
        ]
      : []),
    {
      id: "unread",
      label: "Okunmadı olarak işaretle",
      icon: <IconCheck size={16} />,
      separated: true,
      onSelect: actions.onMarkUnread,
    },
    {
      id: "transfer",
      label: "Sohbeti başka personele ata",
      icon: <IconTransfer size={16} />,
      onSelect: actions.onTransfer,
    },
    ...(conversation.can_claim
      ? [
          {
            id: "claim",
            label: "Sohbeti üstlen",
            icon: <IconUser size={16} />,
            onSelect: actions.onClaim,
          },
        ]
      : []),
    // Sohbeti silme moderasyon yetkisi ister (`can_moderate`); yoksa menüde görünmez.
    ...(conversation.can_moderate !== false
      ? [
          {
            id: "delete",
            label: "Sohbeti sil",
            icon: <IconTrash size={16} />,
            danger: true,
            separated: true,
            onSelect: actions.onDelete,
          },
        ]
      : []),
  ];

  if (searchOpen) {
    return (
      <header className="chat-header chat-header--search">
        <IconSearch size={17} className="chat-search-icon" />
        <input
          ref={inputRef}
          type="search"
          className="chat-header-search-input"
          value={searchQuery}
          placeholder="Bu sohbette ara"
          onChange={(e) => onSearchChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onSearchStep(e.shiftKey ? -1 : 1);
            }
            if (e.key === "Escape") onToggleSearch();
          }}
          aria-label="Sohbet içinde ara"
        />
        <span className="chat-search-counter">
          {searchQuery.trim().length < 2
            ? "En az 2 karakter"
            : searchResultCount === 0
              ? "Sonuç yok"
              : `${searchCursor + 1} / ${searchResultCount}`}
        </span>
        <button
          type="button"
          className="chat-icon-btn"
          onClick={() => onSearchStep(-1)}
          disabled={searchResultCount === 0}
          aria-label="Önceki sonuç"
        >
          <IconChevronUp size={18} />
        </button>
        <button
          type="button"
          className="chat-icon-btn"
          onClick={() => onSearchStep(1)}
          disabled={searchResultCount === 0}
          aria-label="Sonraki sonuç"
        >
          <IconChevronDown size={18} />
        </button>
        <button
          type="button"
          className="chat-icon-btn"
          onClick={onToggleSearch}
          aria-label="Aramayı kapat"
        >
          <IconClose size={18} />
        </button>
      </header>
    );
  }

  if (drawerChrome) {
    const hasStatusRow =
      conversation.awaiting_reply ||
      conversation.status === "NEEDS_SUPPORT" ||
      !!conversation.claimed_by_name ||
      conversation.can_claim;

    return (
      <header className="chat-header chat-header--drawer">
        <div className="chat-dh-top">
          <button type="button" className="chat-header-identity" onClick={onToggleInfo}>
            <Avatar name={title} photo={conversation.profil_foto} size={42} />
            <span className="chat-header-text">
              <span className="chat-dh-title-line">
                <span className="chat-header-name">{title}</span>
                {roleLabel ? (
                  <span className={`chat-role-pill is-${conversation.contact_kind}`}>
                    {roleLabel}
                  </span>
                ) : null}
              </span>
              <span className="chat-header-facts">
                {facts.length ? facts.join(" · ") : "WhatsApp sohbeti"}
              </span>
            </span>
          </button>

          <div className="chat-dh-window-actions">
            {drawerChrome.fullscreenHref ? (
              <Link
                href={drawerChrome.fullscreenHref}
                className="chat-dh-expand"
                title="Tam ekran aç"
                aria-label="Tam ekran aç"
                onClick={drawerChrome.onClose}
              >
                <Maximize2 size={14} strokeWidth={2.2} aria-hidden="true" />
                <span>Tam ekran</span>
              </Link>
            ) : null}
            <button
              type="button"
              className="chat-dh-close"
              onClick={drawerChrome.onClose}
              title="Kapat (Esc)"
              aria-label="Kapat"
            >
              <X size={18} strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="chat-dh-sub">
          <div className="chat-dh-statuses">
            {hasStatusRow ? (
              <>
                {conversation.awaiting_reply ? (
                  <span className="chat-status-pill is-warning">
                    Cevap bekliyor{waiting ? ` · ${waiting}` : ""}
                  </span>
                ) : null}
                {conversation.status === "NEEDS_SUPPORT" ? (
                  <span className="chat-status-pill is-danger">Destek gerekiyor</span>
                ) : null}
                {conversation.claimed_by_name ? (
                  <span className="chat-status-pill">Sorumlu: {conversation.claimed_by_name}</span>
                ) : conversation.can_claim ? (
                  <button type="button" className="chat-claim-btn" onClick={actions.onClaim}>
                    Sohbeti üstlen
                  </button>
                ) : null}
              </>
            ) : (
              <span className="chat-dh-hint">İletişim geçmişi</span>
            )}
          </div>

          <div className="chat-header-actions chat-header-actions--drawer">
            <button
              type="button"
              className="chat-icon-btn"
              onClick={onToggleSearch}
              title="Sohbette ara (Ctrl+F)"
              aria-label="Sohbette ara"
            >
              <IconSearch size={16} />
            </button>
            <button
              type="button"
              className={`chat-icon-btn${conversation.is_pinned ? " is-active" : ""}`}
              onClick={actions.onPin}
              title={conversation.is_pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
              aria-label={conversation.is_pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
            >
              <IconPin size={16} />
            </button>
            <button
              type="button"
              className={`chat-icon-btn${conversation.is_muted ? " is-active" : ""}`}
              onClick={actions.onMute}
              title={conversation.is_muted ? "Bildirimleri aç" : "Bildirimleri kapat"}
              aria-label={conversation.is_muted ? "Bildirimleri aç" : "Bildirimleri kapat"}
            >
              {conversation.is_muted ? <IconBellOff size={16} /> : <IconBell size={16} />}
            </button>
            <button
              type="button"
              className="chat-icon-btn"
              onClick={actions.onArchive}
              title={conversation.status === "ARCHIVED" ? "Arşivden çıkar" : "Arşivle"}
              aria-label={conversation.status === "ARCHIVED" ? "Arşivden çıkar" : "Arşivle"}
            >
              <IconArchive size={16} />
            </button>
            <button
              type="button"
              className={`chat-icon-btn${infoOpen ? " is-active" : ""}`}
              onClick={onToggleInfo}
              title="Sohbet bilgileri"
              aria-label="Sohbet bilgileri"
            >
              <IconInfo size={16} />
            </button>
            <button
              type="button"
              className="chat-icon-btn"
              onClick={(e) => setMenu(anchorFromEvent(e))}
              title="Daha fazla"
              aria-label="Daha fazla"
            >
              <IconMore size={16} />
            </button>
          </div>
        </div>

        {drawerChrome.accounts && drawerChrome.accounts.length > 1 && drawerChrome.onAccountChange ? (
          <div className="chat-dh-account-row">
            <span className="chat-dh-account-label">Hat:</span>
            <select
              className="chat-dh-account-select"
              value={drawerChrome.accountId}
              disabled={drawerChrome.opening}
              onChange={(e) => drawerChrome.onAccountChange?.(e.target.value)}
              aria-label="WhatsApp hesabı"
            >
              {drawerChrome.accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        {drawerChrome.opening ? (
          <p className="chat-drawer-status" role="status">Konuşma güncelleniyor…</p>
        ) : drawerChrome.error ? (
          <p className="chat-drawer-status is-error" role="alert">{drawerChrome.error}</p>
        ) : null}

        <ChatMenu items={menuItems} anchor={menu} onClose={() => setMenu(null)} />
      </header>
    );
  }

  return (
    <header className="chat-header">
      <button
        type="button"
        className="chat-icon-btn chat-back-btn"
        onClick={onBack}
        aria-label="Sohbet listesine dön"
      >
        <IconBack size={20} />
      </button>

      <button type="button" className="chat-header-identity" onClick={onToggleInfo}>
        <Avatar name={title} photo={conversation.profil_foto} size={38} />
        <span className="chat-header-text">
          <span className="cw-header-title-row">
            <span className="chat-header-name">{title}</span>
            <span className={`cw-line-chip is-${line.key}`} title={line.label}>
              {line.label}
            </span>
          </span>
          <span className="chat-header-facts">{facts.join(" · ") || "WhatsApp sohbeti"}</span>
        </span>
      </button>

      <div className="chat-header-status">
        {conversation.status === "NEEDS_SUPPORT" ? (
          <span className="chat-status-pill is-danger">Destek</span>
        ) : conversation.awaiting_reply ? (
          <span className="chat-status-pill is-warning">
            Bekliyor{waiting ? ` · ${waiting}` : ""}
          </span>
        ) : null}
        {actions.onResolve && (conversation.status === "NEEDS_SUPPORT" || conversation.awaiting_reply) ? (
          <button
            type="button"
            className="chat-btn"
            onClick={actions.onResolve}
            title="Veliye mesaj atmadan desteği / bekleme rozetini kapat"
          >
            <IconCheck size={14} />
            Kapat
          </button>
        ) : null}
        {conversation.claimed_by_name ? (
          <span className="chat-status-pill">{conversation.claimed_by_name}</span>
        ) : conversation.can_claim ? (
          <button type="button" className="chat-btn chat-btn--soft" onClick={actions.onClaim}>
            Üstlen
          </button>
        ) : null}
      </div>

      <div className="chat-header-actions">
        <button
          type="button"
          className="chat-icon-btn cw-hide-xs"
          onClick={onToggleSearch}
          title="Sohbette ara (Ctrl+F)"
          aria-label="Sohbette ara"
        >
          <IconSearch size={17} />
        </button>
        <button
          type="button"
          className={`chat-icon-btn cw-hide-mobile${conversation.is_pinned ? " is-active" : ""}`}
          onClick={actions.onPin}
          title={conversation.is_pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
          aria-label={conversation.is_pinned ? "Sabitlemeyi kaldır" : "Sabitle"}
        >
          <IconPin size={17} />
        </button>
        <button
          type="button"
          className={`chat-icon-btn cw-hide-mobile${conversation.is_muted ? " is-active" : ""}`}
          onClick={actions.onMute}
          title={conversation.is_muted ? "Bildirimleri aç" : "Bildirimleri kapat"}
          aria-label={conversation.is_muted ? "Bildirimleri aç" : "Bildirimleri kapat"}
        >
          {conversation.is_muted ? <IconBellOff size={17} /> : <IconBell size={17} />}
        </button>
        <button
          type="button"
          className="chat-icon-btn cw-hide-mobile"
          onClick={actions.onArchive}
          title={conversation.status === "ARCHIVED" ? "Arşivden çıkar" : "Arşivle"}
          aria-label={conversation.status === "ARCHIVED" ? "Arşivden çıkar" : "Arşivle"}
        >
          <IconArchive size={17} />
        </button>
        <button
          type="button"
          className={`chat-icon-btn cw-hide-xxs${infoOpen ? " is-active" : ""}`}
          onClick={onToggleInfo}
          title="Sohbet bilgileri (I)"
          aria-label="Sohbet bilgileri"
        >
          <IconInfo size={17} />
        </button>
        <button
          type="button"
          className="chat-icon-btn"
          onClick={(e) => setMenu(anchorFromEvent(e))}
          title="Daha fazla"
          aria-label="Daha fazla"
        >
          <IconMore size={17} />
        </button>
      </div>

      <ChatMenu items={menuItems} anchor={menu} onClose={() => setMenu(null)} />
    </header>
  );
}
