"use client";

import Link from "next/link";
import KurumLogo from "@/components/branding/KurumLogo";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Armchair,
  BarChart2,
  BellRing,
  BookMarked,
  Boxes,
  Cake,
  CalendarCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  DoorOpen,
  Layers,
  LayoutDashboard,
  Library,
  ListChecks,
  Lock,
  LogOut,
  Menu,
  MessageCircle,
  PhoneCall,
  Search,
  Send,
  ShieldCheck,
  TrendingUp,
  UserCheck,
} from "lucide-react";
import {
  COACH_NAV_GROUPS,
  COACH_NAV_ITEMS,
  canSeeCoachNavEntry,
  isCoachNavActive,
  isCoachNavChildActive,
  type CoachNavBadgeKey,
  type CoachNavChildDef,
  type CoachNavGroupKey,
  type CoachNavItemDef,
} from "@/components/coach/coachNavItems";
import { useAuth } from "@/lib/contexts/AuthContext";
import { useCoachMenuOrder } from "@/hooks/useCoachMenuOrder";
import { useCoachNavBadges } from "@/hooks/useCoachNavBadges";

type CoachSidebarProps = {
  isOpen: boolean;
  isDesktop: boolean;
  isPhone: boolean;
  mobileDrawerOpen: boolean;
  onToggle: () => void;
  onCloseMobile: () => void;
  onLogout: () => void;
};

function formatBadge(count: number) {
  return count > 99 ? "99+" : String(count);
}

function getPopoverChildIcon(childId: string) {
  const props = { size: 15, strokeWidth: 1.85, "aria-hidden": true as const };
  switch (childId) {
    case "odev-kontrol": return <ClipboardCheck {...props} />;
    case "odev-paketleri": return <Boxes {...props} />;
    case "kaynaklar": return <Library {...props} />;
    case "kaynak-havuzu": return <BookMarked {...props} />;
    case "yoklama": return <CalendarCheck {...props} />;
    case "yoklama-takibi": return <TrendingUp {...props} />;
    case "olcme-liste": return <ListChecks {...props} />;
    case "olcme-oturum": return <Layers {...props} />;
    case "olcme-salon": return <DoorOpen {...props} />;
    case "mesajlar": return <MessageCircle {...props} />;
    case "gorusmeler": return <PhoneCall {...props} />;
    case "toplu-gonder": return <Send {...props} />;
    case "bildirim-sablonlari": return <BellRing {...props} />;
    case "dogum-gunleri": return <Cake {...props} />;
    case "kutuphane-dashboard": return <LayoutDashboard {...props} />;
    case "kutuphane-salonlar": return <Armchair {...props} />;
    case "kutuphane-dolaplar": return <Lock {...props} />;
    case "kutuphane-atamalar": return <UserCheck {...props} />;
    case "kutuphane-ders-programi": return <Clock {...props} />;
    case "kutuphane-izinler": return <ShieldCheck {...props} />;
    case "kutuphane-analitik": return <BarChart2 {...props} />;
    default: return <ChevronRight {...props} />;
  }
}

function NavChevron({ expanded }: { expanded: boolean }) {
  return (
    <span className={`coach-nav-chevron${expanded ? " is-expanded" : ""}`} aria-hidden>
      <ChevronDown size={14} strokeWidth={2} />
    </span>
  );
}

export default function CoachSidebar({
  isOpen,
  isDesktop,
  isPhone,
  mobileDrawerOpen,
  onToggle,
  onCloseMobile,
  onLogout,
}: CoachSidebarProps) {
  const pathname = usePathname();
  const { user } = useAuth();
  const { reorder, getOrderedItems } = useCoachMenuOrder();
  const asideRef = useRef<HTMLElement | null>(null);
  const { homework: kontrolBadge, messages: mesajlarBadge } = useCoachNavBadges();
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragGroup, setDragGroup] = useState<CoachNavGroupKey | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragPosition, setDragPosition] = useState<"before" | "after">("after");
  const [expandedMenus, setExpandedMenus] = useState<string[]>([]);
  const [menuQuery, setMenuQuery] = useState("");

  useEffect(() => {
    const el = asideRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const nav = el.querySelector(".coach-nav-sidebar");
      if (!(nav instanceof HTMLElement)) return;
      const max = Math.max(0, nav.scrollHeight - nav.clientHeight);
      if (max <= 0) {
        e.preventDefault();
        return;
      }
      const next = Math.min(max, Math.max(0, nav.scrollTop + e.deltaY));
      if (next !== nav.scrollTop) {
        e.preventDefault();
        nav.scrollTop = next;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setExpandedMenus([]);
      return;
    }
    const activeParent = COACH_NAV_ITEMS.find(
      (item) => item.children?.length && isCoachNavActive(pathname, item),
    );
    setExpandedMenus(activeParent ? [activeParent.id] : []);
  }, [isOpen, pathname]);

  const toggleSubmenu = (id: string) => {
    setExpandedMenus((prev) => (prev.includes(id) ? [] : [id]));
  };

  const badgeCounts: Record<CoachNavBadgeKey, number> = {
    homework: kontrolBadge,
    messages: mesajlarBadge,
  };
  const query = menuQuery.trim().toLocaleLowerCase("tr");
  const matches = (label: string) => label.toLocaleLowerCase("tr").includes(query);

  const visibleItems = getOrderedItems().flatMap((item) => {
    if (!canSeeCoachNavEntry(item, user)) return [];
    if (!item.children?.length) {
      return !query || matches(item.label) ? [item] : [];
    }
    const visible = item.children.filter((child) => canSeeCoachNavEntry(child, user));
    const children =
      query && !matches(item.label) ? visible.filter((child) => matches(child.label)) : visible;
    if (!children.length) return [];
    const badge = children.reduce(
      (sum, child) => sum + (child.badgeKey ? badgeCounts[child.badgeKey] : 0),
      0,
    );
    return [{ ...item, children, badge }];
  });

  const handleDragStart = (e: DragEvent, id: string, group: CoachNavGroupKey) => {
    if (!isOpen) return;
    setDragId(id);
    setDragGroup(group);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnd = () => {
    if (dragId && dragOverId && dragId !== dragOverId) {
      reorder(dragId, dragOverId, dragPosition);
    }
    setDragId(null);
    setDragGroup(null);
    setDragOverId(null);
  };

  const handleDragOver = (e: DragEvent, id: string, group: CoachNavGroupKey) => {
    if (!isOpen || !dragId || dragId === id || (dragGroup && dragGroup !== group)) return;
    e.preventDefault();
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setDragPosition(e.clientY < rect.top + rect.height / 2 ? "before" : "after");
    setDragOverId(id);
  };

  const closeMobileIfNeeded = () => {
    if (mobileDrawerOpen) onCloseMobile();
  };

  const placeTooltip = (event: { currentTarget: HTMLLIElement }) => {
    if (isOpen) return;
    const item = event.currentTarget;
    const rect = item.getBoundingClientRect();
    const aside = asideRef.current;
    const asideRect = aside?.getBoundingClientRect();
    const asideRight = asideRect?.right ?? rect.right;
    const asideStyle = aside ? window.getComputedStyle(aside) : null;
    const webkitBlur = asideStyle
      ? (asideStyle as CSSStyleDeclaration & { webkitBackdropFilter?: string }).webkitBackdropFilter
      : undefined;
    // backdrop-filter / transform / filter on .coach-sidebar makes it the containing block for position: fixed descendants.
    const isContainingBlock = Boolean(
      asideStyle &&
        asideRect &&
        ((asideStyle.transform && asideStyle.transform !== "none") ||
          (asideStyle.filter && asideStyle.filter !== "none") ||
          (asideStyle.backdropFilter && asideStyle.backdropFilter !== "none") ||
          (webkitBlur && webkitBlur !== "none")),
    );
    const borderTop = isContainingBlock && aside ? aside.clientTop : 0;
    const borderLeft = isContainingBlock && aside ? aside.clientLeft : 0;
    const originLeft = isContainingBlock && asideRect ? asideRect.left + borderLeft : 0;
    const originTop = isContainingBlock && asideRect ? asideRect.top + borderTop : 0;
    const originBottom = isContainingBlock && asideRect ? asideRect.bottom - borderTop : window.innerHeight;
    const gap = 8;
    const bridge = Math.max(24, Math.ceil(asideRight - rect.right + gap + 12));
    const safeTop = Math.max(8, rect.top);
    const safeBottom = Math.max(8, window.innerHeight - rect.bottom);
    item.style.setProperty("--coach-tip-x", `${asideRight + gap - originLeft}px`);
    item.style.setProperty("--coach-tip-bridge", `${bridge}px`);
    item.style.setProperty("--coach-tip-y", `${rect.top + rect.height / 2 - originTop}px`);
    item.style.setProperty("--coach-tip-top", `${safeTop - originTop}px`);
    item.style.setProperty("--coach-tip-bottom", `${safeBottom - (window.innerHeight - originBottom)}px`);
    item.toggleAttribute("data-tip-up", rect.top > window.innerHeight / 2);
  };

  const renderSubmenuLink = (child: CoachNavChildDef) => {
    const childActive = isCoachNavChildActive(pathname, child);
    return (
      <li key={child.id} className="coach-nav-subitem">
        <Link
          href={child.href}
          className={`coach-nav-sublink${childActive ? " is-active" : ""}`}
          aria-current={childActive ? "page" : undefined}
          onClick={closeMobileIfNeeded}
        >
          {child.label}
          {child.badgeKey && badgeCounts[child.badgeKey] > 0 && (
            <span className="coach-nav-badge">{formatBadge(badgeCounts[child.badgeKey])}</span>
          )}
        </Link>
      </li>
    );
  };

  const renderNavItem = (item: CoachNavItemDef & { badge?: number }) => {
    const hasChildren = !!item.children?.length;
    const itemGroup: CoachNavGroupKey = item.group ?? "workspace";
    const active = isCoachNavActive(pathname, item);
    const badge = item.badge;
    const isExpanded = Boolean(query) || expandedMenus.includes(item.id);
    const isDragOver = dragOverId === item.id;

    if (hasChildren) {
      return (
        <li
          key={item.id}
          className={`coach-nav-item coach-nav-group${isExpanded ? " is-open" : ""}${isDragOver ? ` drag-over-${dragPosition}` : ""}${dragId === item.id ? " is-dragging" : ""}`}
          draggable={isDesktop && isOpen}
          onDragStart={(e) => handleDragStart(e, item.id, itemGroup)}
          onDragEnd={handleDragEnd}
          onDragOver={(e) => handleDragOver(e, item.id, itemGroup)}
          onMouseEnter={placeTooltip}
          onFocus={placeTooltip}
        >
          <button
            type="button"
            className={`coach-nav-link coach-nav-group-toggle${active ? " is-active" : ""}`}
            onClick={() => toggleSubmenu(item.id)}
            aria-expanded={isExpanded}
            aria-label={!isOpen ? item.label : undefined}
          >
            {active && (
              <motion.span
                layoutId="coach-nav-active-pill"
                className="coach-nav-active-pill"
                transition={{ type: "spring", stiffness: 460, damping: 36 }}
                aria-hidden
              />
            )}
            <span className="coach-nav-icon">{item.icon}</span>
            {isOpen && (
              <>
                <span className="coach-nav-label">{item.label}</span>
                {!isExpanded && badge != null && badge > 0 && (
                  <span className="coach-nav-badge">{formatBadge(badge)}</span>
                )}
                <NavChevron expanded={isExpanded} />
              </>
            )}
          </button>
          <AnimatePresence initial={false}>
            {isOpen && isExpanded && (
              <motion.ul
                className="coach-nav-submenu is-open"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.18, ease: "easeOut" }}
                style={{ overflow: "hidden" }}
              >
                {item.children!.map(renderSubmenuLink)}
              </motion.ul>
            )}
          </AnimatePresence>
          {!isOpen && (
            <>
              <span className="coach-nav-tooltip">{item.label}</span>
              <div className="coach-nav-submenu-tooltip">
                <div className="coach-nav-submenu-tooltip-title">
                  <span className="coach-popover-title-icon">{item.icon}</span>
                  <span>{item.label}</span>
                </div>
                <div className="coach-popover-list">
                  {item.children!.map((child) => {
                    const childActive = isCoachNavChildActive(pathname, child);
                    return (
                      <Link
                        key={child.id}
                        href={child.href}
                        className={`coach-nav-sublink${childActive ? " is-active" : ""}`}
                        aria-current={childActive ? "page" : undefined}
                        onClick={closeMobileIfNeeded}
                      >
                        <span className="coach-popover-icon">{getPopoverChildIcon(child.id)}</span>
                        <span className="coach-popover-label">{child.label}</span>
                        {child.badgeKey && badgeCounts[child.badgeKey] > 0 && (
                          <span className="coach-nav-badge">
                            {formatBadge(badgeCounts[child.badgeKey])}
                          </span>
                        )}
                        <ChevronRight size={13} strokeWidth={2} className="coach-popover-arrow" aria-hidden />
                      </Link>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </li>
      );
    }

    return (
      <li
        key={item.id}
        className={`coach-nav-item${isDragOver ? ` drag-over-${dragPosition}` : ""}${dragId === item.id ? " is-dragging" : ""}`}
        draggable={isDesktop && isOpen}
        onDragStart={(e) => handleDragStart(e, item.id, itemGroup)}
        onDragEnd={handleDragEnd}
        onDragOver={(e) => handleDragOver(e, item.id, itemGroup)}
        onMouseEnter={placeTooltip}
        onFocus={placeTooltip}
      >
        <Link
          href={item.href}
          className={`coach-nav-link${active ? " is-active" : ""}`}
          aria-current={active ? "page" : undefined}
          aria-label={!isOpen ? item.label : undefined}
          onClick={closeMobileIfNeeded}
        >
          {active && (
            <motion.span
              layoutId="coach-nav-active-pill"
              className="coach-nav-active-pill"
              transition={{ type: "spring", stiffness: 460, damping: 36 }}
              aria-hidden
            />
          )}
          <span className="coach-nav-icon">{item.icon}</span>
          {isOpen && <span className="coach-nav-label">{item.label}</span>}
          {isOpen && badge != null && badge > 0 && (
            <span className="coach-nav-badge">{formatBadge(badge)}</span>
          )}
        </Link>
        {!isOpen && <span className="coach-nav-tooltip">{item.label}</span>}
      </li>
    );
  };

  // Konsept 1+3: Gruplu görünüm (sadece açıkken başlıklar görünür, dar rail'de sade ikon listesi)
  const groupedSections: { key: CoachNavGroupKey; label: string; items: (CoachNavItemDef & { badge?: number })[] }[] =
    COACH_NAV_GROUPS.map((group) => ({
      key: group.key,
      label: group.label,
      items: visibleItems.filter((item) => (item.group ?? "workspace") === group.key),
    })).filter((g) => g.items.length > 0);

  const pendingTotal = kontrolBadge + mesajlarBadge;
  const isAllClear = pendingTotal === 0;
  const progressPct = isAllClear ? 100 : Math.max(12, Math.min(88, Math.round((1 / (1 + pendingTotal * 0.25)) * 100)));

  return (
    <aside
      ref={asideRef}
      className={`coach-sidebar${isOpen ? " is-open" : " is-collapsed"}`}
      id="coach-sidebar"
      aria-hidden={isPhone && !mobileDrawerOpen}
    >
      <div className="coach-sidebar-header">
        <div className="coach-logo-container">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/img/3k-logo-transparent.png"
            alt="3K Kampüs"
            className="coach-logo-light"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/img/beyaz-logo.png"
            alt="3K Kampüs"
            className="coach-logo-dark"
          />
        </div>
        <button
          type="button"
          className="coach-sidebar-toggle"
          onClick={onToggle}
          aria-label={isOpen ? "Menüyü daralt" : "Menüyü genişlet"}
          title={isOpen ? "Daralt ([)" : "Genişlet ([)"}
        >
          {isOpen ? <ChevronLeft size={16} strokeWidth={2.1} /> : <ChevronRight size={16} strokeWidth={2.1} />}
        </button>
      </div>

      <nav className="coach-nav-sidebar" aria-label="Koç menüsü">
        {!isDesktop && isOpen && (
          <div className="coach-menu-search">
            <Search size={16} strokeWidth={2} aria-hidden />
            <input
              value={menuQuery}
              onChange={(event) => setMenuQuery(event.target.value)}
              placeholder="Menüde ara"
              aria-label="Menüde ara"
            />
          </div>
        )}

        {isOpen ? (
          <div className="coach-nav-groups">
            {groupedSections.map((group) => (
              <div key={group.key} className="coach-nav-section">
                <div className="coach-nav-section-title">{group.label}</div>
                <ul className="coach-nav-list">{group.items.map(renderNavItem)}</ul>
              </div>
            ))}
          </div>
        ) : (
          <ul className="coach-nav-list">{visibleItems.map(renderNavItem)}</ul>
        )}
      </nav>

      {/* Bugünkü Durum mini özet kartı (geniş masaüstü) */}
      {isDesktop && isOpen && (
        <div className="coach-sidebar-mini-wrap">
          <div className={`coach-sidebar-mini-card${isAllClear ? " is-clear" : ""}`}>
            <Link href="/coach/dashboard" className="coach-sidebar-mini-head">
              <span>Bugünkü Durum</span>
              <span className="coach-sidebar-mini-dot" aria-hidden />
            </Link>
            <div className="coach-sidebar-mini-stats">
              <Link href="/coach/odev/kontrol" className="coach-sidebar-mini-link">
                <b>{kontrolBadge}</b> ödev kontrol
              </Link>
              <span aria-hidden>·</span>
              <Link href="/coach/sohbetler" className="coach-sidebar-mini-link">
                <b>{mesajlarBadge}</b> sohbet
              </Link>
            </div>
            <div className="coach-sidebar-mini-bar" aria-hidden>
              <span style={{ width: `${progressPct}%` }} />
            </div>
            <div className="coach-sidebar-mini-note">
              {isAllClear ? "Bekleyen iş yok" : `${pendingTotal} bekleyen aksiyon`}
            </div>
          </div>
        </div>
      )}

      {/* Mobil / tablet çekmecede Çıkış Yap */}
      {!isDesktop && (
        <div className="coach-sidebar-footer">
          <button
            type="button"
            className="coach-logout-btn"
            onClick={onLogout}
            title="Çıkış Yap"
            aria-label="Çıkış Yap"
          >
            {isOpen ? (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <LogOut size={16} strokeWidth={2} aria-hidden />
                <span>Çıkış Yap</span>
              </span>
            ) : (
              <LogOut size={18} strokeWidth={2} aria-hidden />
            )}
          </button>
        </div>
      )}
    </aside>
  );
}

const navIcon = (id: string) => COACH_NAV_ITEMS.find((item) => item.id === id)?.icon;

const MOBILE_BOTTOM_ITEMS: {
  id: string;
  href: string;
  label: string;
  iconId: string;
  badgeKey?: CoachNavBadgeKey;
}[] = [
  { id: "dashboard", href: "/coach/dashboard", label: "Bugün", iconId: "dashboard" },
  { id: "ogrenciler", href: "/coach/ogrenciler", label: "Öğrenciler", iconId: "ogrenciler" },
  { id: "odev-kontrol", href: "/coach/odev/kontrol", label: "Ödev", iconId: "odevler", badgeKey: "homework" },
  { id: "mesajlar", href: "/coach/sohbetler", label: "Sohbet", iconId: "iletisim", badgeKey: "messages" },
];

type CoachBottomNavProps = {
  onMenuClick: () => void;
  menuOpen: boolean;
};

export function CoachBottomNav({ onMenuClick, menuOpen }: CoachBottomNavProps) {
  const pathname = usePathname();
  const badges = useCoachNavBadges();

  return (
    <nav className="coach-nav-bottom" aria-label="Koç menüsü mobil">
      <ul className="coach-nav-list">
        {MOBILE_BOTTOM_ITEMS.map((item) => {
          const active = isCoachNavActive(pathname, { ...item, icon: null });
          const badge = item.badgeKey ? badges[item.badgeKey] : 0;
          return (
            <li key={item.id}>
              <Link
                href={item.href}
                className={`coach-nav-link${active ? " is-active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <span className="coach-nav-icon">{navIcon(item.iconId)}</span>
                {badge > 0 && <span className="coach-nav-bottom-badge">{formatBadge(badge)}</span>}
                <span className="coach-nav-label">{item.label}</span>
              </Link>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            className={`coach-nav-link coach-nav-menu-btn${menuOpen ? " is-active" : ""}`}
            onClick={onMenuClick}
            aria-label="Tüm menü"
            aria-expanded={menuOpen}
          >
            <span className="coach-nav-icon">
              <Menu size={20} strokeWidth={2} aria-hidden />
            </span>
            <span className="coach-nav-label">Menü</span>
          </button>
        </li>
      </ul>
    </nav>
  );
}
