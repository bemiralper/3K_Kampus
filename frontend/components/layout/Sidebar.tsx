"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useState, useRef, useEffect, useMemo, useCallback } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ChevronLeft, ChevronRight, Search, X } from "lucide-react";
import { useSubmenuOrderMap } from "@/hooks/useMenuOrder";
import { useAuth } from "@/lib/contexts/AuthContext";
import { useAdminNavBadges } from "@/hooks/useAdminNavBadges";
import type { AdminTheme } from "@/hooks/useAdminTheme";
import {
  ADMIN_NAV_GROUPS,
  ADMIN_NAV_ITEMS,
  MESAJLAR_HREF,
  ODEV_KONTROL_HREF,
  canSeeAdminNavEntry,
  pathMatchesAdminMenuItem,
  resolveActiveAdminSubHref,
  trLower,
  type AdminMenuItem,
  type AdminNavGroupKey,
  type AdminSubMenuItem,
} from "@/components/layout/adminNavItems";

function formatBadge(count: number) {
  return count > 99 ? "99+" : String(count);
}

// ─── Menu Order Hook (user-scoped localStorage, drag & drop) ───
function useMenuOrder(defaultItems: AdminMenuItem[], userKey: string) {
  const storageKey = `sidebar-menu-order:${userKey}`;
  const [orderedIds, setOrderedIds] = useState<string[]>(() =>
    defaultItems.map((i) => i.id),
  );

  useEffect(() => {
    const allIds = defaultItems.map((i) => i.id);
    try {
      const saved =
        localStorage.getItem(storageKey) ??
        (userKey === "anon" ? null : localStorage.getItem("sidebar-menu-order"));
      if (saved) {
        const parsed: string[] = JSON.parse(saved);
        const valid = Array.isArray(parsed) ? parsed.filter((id) => allIds.includes(id)) : [];
        const missing = allIds.filter((id) => !valid.includes(id));
        if (valid.length > 0) {
          setOrderedIds([...valid, ...missing]);
          return;
        }
      }
    } catch {
      /* ignore */
    }
    setOrderedIds(allIds);
  }, [storageKey, userKey, defaultItems]);

  const reorder = useCallback(
    (fromId: string, toId: string, position: "before" | "after") => {
      setOrderedIds((prev) => {
        const next = prev.filter((id) => id !== fromId);
        const targetIdx = next.indexOf(toId);
        if (targetIdx === -1) return prev;
        const insertIdx = position === "before" ? targetIdx : targetIdx + 1;
        next.splice(insertIdx, 0, fromId);
        try {
          localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          /* ignore */
        }
        return next;
      });
    },
    [storageKey],
  );

  const getOrdered = useCallback(
    (items: AdminMenuItem[]): AdminMenuItem[] => {
      const map = new Map(items.map((i) => [i.id, i]));
      const result: AdminMenuItem[] = [];
      for (const id of orderedIds) {
        const item = map.get(id);
        if (item) result.push(item);
      }
      for (const item of items) {
        if (!result.find((r) => r.id === item.id)) result.push(item);
      }
      return result;
    },
    [orderedIds],
  );

  return { reorder, getOrdered };
}

interface SidebarProps {
  isOpen: boolean;
  onToggle: () => void;
  isDesktop?: boolean;
  onCloseMobile?: () => void;
  theme?: AdminTheme;
}

export default function Sidebar({
  isOpen,
  onToggle,
  isDesktop = true,
  onCloseMobile,
  theme = "light",
}: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const activeTab = searchParams.get("tab");
  const [menuHint, setMenuHint] = useState<string | null>(null);
  const asideRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const root = document.documentElement;
    const read = () => setMenuHint(root.dataset.menuHint || null);
    read();
    const observer = new MutationObserver(read);
    observer.observe(root, { attributes: true, attributeFilter: ["data-menu-hint"] });
    return () => observer.disconnect();
  }, []);

  // Scrollbar gizliyken de panelin her yerinde fare tekerleği ile akıcı kaydırma (Koç portalıyla aynı)
  useEffect(() => {
    const el = asideRef.current;
    if (!el || !isDesktop) return;
    const onWheel = (e: WheelEvent) => {
      const nav = el.querySelector(".sidebar-nav");
      if (!(nav instanceof HTMLElement)) return;
      const max = Math.max(0, nav.scrollHeight - nav.clientHeight);
      if (max <= 0) return;
      const next = Math.min(max, Math.max(0, nav.scrollTop + e.deltaY));
      if (next !== nav.scrollTop) {
        e.preventDefault();
        nav.scrollTop = next;
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isDesktop]);

  const { user } = useAuth();
  const userKey = user?.id != null ? String(user.id) : "anon";

  const [expandedMenus, setExpandedMenus] = useState<string[]>([]);
  const [hoveredMenuId, setHoveredMenuId] = useState<string | null>(null);
  const [tooltipStyle, setTooltipStyle] = useState<React.CSSProperties>({});
  const [searchQuery, setSearchQuery] = useState("");
  const navItemRefs = useRef<Record<string, HTMLLIElement | null>>({});
  const hoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const enterTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingExpandRef = useRef<string | null>(null);

  const { reorder, getOrdered } = useMenuOrder(ADMIN_NAV_ITEMS, userKey);
  const { homework: kontrolBadgeCount, messages: mesajlarBadgeCount } = useAdminNavBadges(pathname);

  const visibleNavItems = useMemo(() => {
    return ADMIN_NAV_ITEMS.filter((item) => canSeeAdminNavEntry(item, user))
      .map((item) => {
        if (!item.children) return item;
        const children = item.children.filter(
          (child) => !child.hidden && canSeeAdminNavEntry(child, user),
        );
        return { ...item, children };
      })
      .filter((item) => !item.children || item.children.length > 0);
  }, [user]);

  const submenuParents = useMemo(
    () =>
      visibleNavItems
        .filter((i) => i.children?.length)
        .map((i) => ({ id: i.id, childIds: i.children!.map((c) => c.href) })),
    [visibleNavItems],
  );
  const { reorderSubmenu, getOrderedChildren } = useSubmenuOrderMap(
    `sidebar-submenu-order:${userKey}`,
    submenuParents,
  );

  // Drag & Drop state
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragGroup, setDragGroup] = useState<AdminNavGroupKey | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [dragPosition, setDragPosition] = useState<"before" | "after">("after");
  const [subDrag, setSubDrag] = useState<{ parentId: string; href: string; group?: string } | null>(null);
  const [subDragOver, setSubDragOver] = useState<{ parentId: string; href: string } | null>(null);
  const [subDragPosition, setSubDragPosition] = useState<"before" | "after">("after");

  useEffect(() => {
    return () => {
      if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
      if (enterTimeoutRef.current) clearTimeout(enterTimeoutRef.current);
    };
  }, []);

  // Sidebar açıldığında / rota veya ?tab değişince yalnızca aktif üst menüyü aç
  useEffect(() => {
    if (!isOpen) {
      setExpandedMenus([]);
      setHoveredMenuId(null);
      return;
    }
    if (pendingExpandRef.current) {
      setExpandedMenus([pendingExpandRef.current]);
      pendingExpandRef.current = null;
      return;
    }
    const activeParent = visibleNavItems.find(
      (item) =>
        item.children &&
        item.children.some((child) => pathMatchesAdminMenuItem(pathname, activeTab, child)),
    );
    setExpandedMenus(activeParent ? [activeParent.id] : []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pathname, activeTab]);

  // Masaüstünde arama kutusu kapalı olduğu için yalnızca mobilde filtreleme aktif
  const normalizedQuery = !isDesktop ? trLower(searchQuery.trim()) : "";
  const isSearching = normalizedQuery.length > 0;

  const filteredNavItems = useMemo(() => {
    const ordered = getOrdered(visibleNavItems);
    if (!normalizedQuery) return ordered;
    return ordered.flatMap((item) => {
      const parentMatches = trLower(item.label).includes(normalizedQuery);
      if (!item.children?.length) {
        return parentMatches ? [item] : [];
      }
      if (parentMatches) return [item];
      const matchingChildren = item.children.filter((child) =>
        trLower(child.label).includes(normalizedQuery),
      );
      if (matchingChildren.length === 0) return [];
      return [{ ...item, children: matchingChildren }];
    });
  }, [normalizedQuery, getOrdered, visibleNavItems]);

  const groupedSections = useMemo(() => {
    return ADMIN_NAV_GROUPS.map((group) => ({
      key: group.key,
      label: group.label,
      items: filteredNavItems.filter((item) => item.navGroup === group.key),
    })).filter((g) => g.items.length > 0);
  }, [filteredNavItems]);

  const toggleSubmenu = (id: string) => {
    setExpandedMenus((prev) => (prev.includes(id) ? [] : [id]));
  };

  const handleNavNavigate = useCallback(() => {
    if (!isDesktop && isOpen) {
      onCloseMobile?.();
    }
    setHoveredMenuId(null);
  }, [isDesktop, isOpen, onCloseMobile]);

  // ─── Drag & Drop Handlers (grup içinde sınırlı) ───
  const handleDragStart = (e: React.DragEvent, id: string, group: AdminNavGroupKey) => {
    setDragId(id);
    setDragGroup(group);
    e.dataTransfer.effectAllowed = "move";
    requestAnimationFrame(() => {
      navItemRefs.current[id]?.classList.add("dragging");
    });
  };

  const handleDragEnd = () => {
    Object.values(navItemRefs.current).forEach((el) => {
      el?.classList.remove("dragging", "drag-over-top", "drag-over-bottom");
    });
    if (dragId && dragOverId && dragId !== dragOverId) {
      reorder(dragId, dragOverId, dragPosition);
    }
    setDragId(null);
    setDragGroup(null);
    setDragOverId(null);
  };

  const handleDragOver = (e: React.DragEvent, id: string, group: AdminNavGroupKey) => {
    if (!dragId || id === dragId || (dragGroup && dragGroup !== group)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";

    const el = navItemRefs.current[id];
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pos = e.clientY < rect.top + rect.height / 2 ? "before" : "after";

    Object.values(navItemRefs.current).forEach((ref) => {
      ref?.classList.remove("drag-over-top", "drag-over-bottom");
    });
    el.classList.add(pos === "before" ? "drag-over-top" : "drag-over-bottom");
    setDragOverId(id);
    setDragPosition(pos);
  };

  const handleDragLeave = (id: string) => {
    navItemRefs.current[id]?.classList.remove("drag-over-top", "drag-over-bottom");
  };

  // Aktif menü kontrolü
  const isMenuActive = (item: AdminMenuItem): boolean => {
    if (item.href) {
      return pathname === item.href || Boolean(pathname?.startsWith(`${item.href}/`));
    }
    if (item.children) {
      return resolveActiveAdminSubHref(pathname, activeTab, item.children) != null;
    }
    return false;
  };

  const isSubmenuActive = (child: AdminSubMenuItem, siblings: AdminSubMenuItem[]): boolean => {
    const hinted =
      menuHint &&
      /^\/ogrenciler\/\d+$/.test(pathname || "") &&
      siblings.some((sibling) => sibling.href === menuHint);
    const activeHref = hinted ? menuHint : resolveActiveAdminSubHref(pathname, activeTab, siblings);
    return activeHref === child.href;
  };

  const getChildBadge = (child: AdminSubMenuItem): number | undefined => {
    if (child.href === ODEV_KONTROL_HREF) {
      return kontrolBadgeCount > 0 ? kontrolBadgeCount : undefined;
    }
    if (child.href === MESAJLAR_HREF) {
      return mesajlarBadgeCount > 0 ? mesajlarBadgeCount : undefined;
    }
    return child.badge;
  };

  const getParentBadge = (item: AdminMenuItem): number => {
    if (!item.children?.length) return item.badge ?? 0;
    return item.children.reduce((sum, child) => sum + (getChildBadge(child) ?? 0), 0);
  };

  // Hover handler - collapsed flyout
  const handleMouseEnter = (id: string) => {
    if (isOpen) return;
    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
    if (enterTimeoutRef.current) clearTimeout(enterTimeoutRef.current);

    enterTimeoutRef.current = setTimeout(() => {
      const element = navItemRefs.current[id];
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const asideRight = asideRef.current?.getBoundingClientRect().right ?? rect.right;
      const menuItem = visibleNavItems.find((item) => item.id === id);
      const childCount = menuItem?.children?.length || 0;
      const hasGroups = Boolean(menuItem?.children?.some((c) => c.group));
      const estimatedHeight = 56 + childCount * 38 + (hasGroups ? 90 : 0);
      const viewportHeight = window.innerHeight;
      let topPosition = rect.top;
      const bottomOverflow = rect.top + estimatedHeight - viewportHeight;
      if (bottomOverflow > 0) {
        topPosition = Math.max(12, rect.top - bottomOverflow - 12);
      }
      setTooltipStyle({
        top: topPosition,
        left: asideRight + 10,
        maxHeight: viewportHeight - 24,
      });
      setHoveredMenuId(id);
    }, 90);
  };

  const handleMouseLeave = () => {
    if (enterTimeoutRef.current) clearTimeout(enterTimeoutRef.current);
    hoverTimeoutRef.current = setTimeout(() => {
      setHoveredMenuId(null);
    }, 180);
  };

  const handleTooltipMouseEnter = () => {
    if (hoverTimeoutRef.current) clearTimeout(hoverTimeoutRef.current);
  };

  const handleTooltipMouseLeave = () => {
    setHoveredMenuId(null);
  };

  const renderSubmenuItems = (item: AdminMenuItem) => {
    if (!item.children) return null;
    const orderedChildren = getOrderedChildren(item.id, item.children);
    const hasGroups = orderedChildren.some((c) => c.group);

    const renderSubLink = (child: AdminSubMenuItem) => {
      const badge = getChildBadge(child);
      const active = isSubmenuActive(child, orderedChildren);
      const isSubOver =
        subDragOver?.parentId === item.id &&
        subDragOver.href === child.href &&
        subDrag?.href !== child.href;
      return (
        <li
          className={`submenu-item${isSubOver ? ` drag-over-${subDragPosition}` : ""}${subDrag?.parentId === item.id && subDrag.href === child.href ? " is-dragging" : ""}`}
          key={child.href}
          draggable={isOpen && !isSearching}
          onDragStart={(e) => {
            e.stopPropagation();
            setSubDrag({ parentId: item.id, href: child.href, group: child.group });
            e.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={() => {
            if (
              subDrag &&
              subDragOver &&
              subDrag.parentId === subDragOver.parentId &&
              subDrag.href !== subDragOver.href
            ) {
              reorderSubmenu(subDrag.parentId, subDrag.href, subDragOver.href, subDragPosition);
            }
            setSubDrag(null);
            setSubDragOver(null);
          }}
          onDragOver={(e) => {
            if (
              !isOpen ||
              !subDrag ||
              subDrag.parentId !== item.id ||
              subDrag.href === child.href ||
              (subDrag.group || "") !== (child.group || "")
            ) {
              return;
            }
            e.preventDefault();
            e.stopPropagation();
            const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
            setSubDragPosition(e.clientY < rect.top + rect.height / 2 ? "before" : "after");
            setSubDragOver({ parentId: item.id, href: child.href });
          }}
        >
          <Link
            href={child.href}
            className={`admin-nav-sublink${active ? " is-active" : ""}`}
            aria-current={active ? "page" : undefined}
            onClick={handleNavNavigate}
          >
            <span className="admin-nav-sublabel">{child.label}</span>
            {badge && badge > 0 ? <span className="admin-nav-badge">{formatBadge(badge)}</span> : null}
          </Link>
        </li>
      );
    };

    if (!hasGroups) {
      return orderedChildren.map(renderSubLink);
    }

    const groups: Record<string, AdminSubMenuItem[]> = {};
    orderedChildren.forEach((child) => {
      const g = child.group || "Diğer";
      if (!groups[g]) groups[g] = [];
      groups[g].push(child);
    });

    return Object.entries(groups).map(([groupName, children]) => (
      <li key={groupName} className="submenu-group">
        <div className="submenu-group-title">{groupName}</div>
        <ul className="submenu-group-list">{children.map(renderSubLink)}</ul>
      </li>
    ));
  };

  const renderNavItem = (item: AdminMenuItem) => {
    const hasChildren = Boolean(item.children && item.children.length > 0);
    const isExpanded = isOpen && (isSearching || expandedMenus.includes(item.id));
    const isActive = isMenuActive(item);
    const parentBadge = getParentBadge(item);

    return (
      <li
        className={`admin-nav-item${hasChildren ? " has-submenu" : ""}${isExpanded ? " is-expanded" : ""}${isActive ? " is-active" : ""}`}
        key={item.id}
        ref={(el) => {
          navItemRefs.current[item.id] = el;
        }}
        draggable={isDesktop && isOpen && !isSearching}
        onDragStart={(e) => handleDragStart(e, item.id, item.navGroup)}
        onDragEnd={handleDragEnd}
        onDragOver={(e) => handleDragOver(e, item.id, item.navGroup)}
        onDragLeave={() => handleDragLeave(item.id)}
      >
        {hasChildren ? (
          <>
            <button
              type="button"
              className={`admin-nav-link${isActive ? " is-active" : ""}`}
              onClick={() => {
                if (!isOpen) {
                  pendingExpandRef.current = item.id;
                  onToggle();
                  return;
                }
                toggleSubmenu(item.id);
              }}
              onMouseEnter={() => handleMouseEnter(item.id)}
              onMouseLeave={handleMouseLeave}
              aria-label={!isOpen ? item.label : undefined}
              aria-expanded={isExpanded}
            >
              {isActive && (
                <motion.span
                  layoutId="admin-nav-active-pill"
                  className="admin-nav-active-pill"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  aria-hidden
                />
              )}
              <span className="admin-nav-icon">{item.icon}</span>
              {isOpen && (
                <>
                  <span className="admin-nav-label">{item.label}</span>
                  {!isExpanded && parentBadge > 0 && (
                    <span className="admin-nav-badge">{formatBadge(parentBadge)}</span>
                  )}
                  <span className={`admin-nav-chevron${isExpanded ? " is-expanded" : ""}`} aria-hidden>
                    <ChevronDown size={14} strokeWidth={2} />
                  </span>
                </>
              )}
              {!isOpen && parentBadge > 0 && (
                <span className="admin-nav-collapsed-dot" aria-label={`${parentBadge} bildirim`} />
              )}
            </button>

            <AnimatePresence initial={false}>
              {isOpen && isExpanded && (
                <motion.ul
                  className="admin-nav-submenu"
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: "auto" }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={{ duration: 0.18, ease: "easeOut" }}
                  style={{ overflow: "hidden" }}
                >
                  {renderSubmenuItems(item)}
                </motion.ul>
              )}
            </AnimatePresence>
          </>
        ) : (
          <>
            <Link
              href={item.href || "#"}
              className={`admin-nav-link${isActive ? " is-active" : ""}`}
              aria-current={isActive ? "page" : undefined}
              aria-label={!isOpen ? item.label : undefined}
              onClick={handleNavNavigate}
              onMouseEnter={() => handleMouseEnter(item.id)}
              onMouseLeave={handleMouseLeave}
            >
              {isActive && (
                <motion.span
                  layoutId="admin-nav-active-pill"
                  className="admin-nav-active-pill"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  aria-hidden
                />
              )}
              <span className="admin-nav-icon">{item.icon}</span>
              {isOpen && <span className="admin-nav-label">{item.label}</span>}
            </Link>
            {!isOpen && (
              <span
                className={`admin-nav-tooltip${hoveredMenuId === item.id ? " visible" : ""}`}
                style={{ top: tooltipStyle.top, left: tooltipStyle.left }}
              >
                {item.label}
              </span>
            )}
          </>
        )}
      </li>
    );
  };

  const hoveredItem = hoveredMenuId
    ? visibleNavItems.find((item) => item.id === hoveredMenuId)
    : null;
  const hoveredChildren = hoveredItem?.children;

  const renderFlyoutContent = (children: AdminSubMenuItem[]) => {
    const hasGroups = children.some((c) => c.group);
    const renderRow = (child: AdminSubMenuItem) => {
      const badge = getChildBadge(child);
      const active = isSubmenuActive(child, children);
      return (
        <Link
          href={child.href}
          className={`submenu-tooltip-item${active ? " active" : ""}`}
          aria-current={active ? "page" : undefined}
          key={child.href}
          onClick={handleNavNavigate}
        >
          <span className="submenu-tooltip-label">{child.label}</span>
          {badge && badge > 0 ? (
            <span className="admin-nav-badge">{formatBadge(badge)}</span>
          ) : (
            <ChevronRight size={13} strokeWidth={2} className="submenu-tooltip-arrow" aria-hidden />
          )}
        </Link>
      );
    };

    if (!hasGroups) return children.map(renderRow);

    const groups: Record<string, AdminSubMenuItem[]> = {};
    children.forEach((child) => {
      const g = child.group || "Diğer";
      if (!groups[g]) groups[g] = [];
      groups[g].push(child);
    });

    return Object.entries(groups).map(([groupName, groupChildren]) => (
      <div key={groupName} className="submenu-tooltip-group">
        <div className="submenu-tooltip-group-title">{groupName}</div>
        {groupChildren.map(renderRow)}
      </div>
    ));
  };

  return (
    <aside
      ref={asideRef}
      className={`sidebar admin-coach-sidebar${isOpen ? " open is-open" : " is-collapsed"}`}
      id="sidebar"
      aria-label="Yönetici menüsü"
      data-theme={theme}
    >
      <div className="admin-sidebar-header">
        <Link href="/dashboard" className="admin-logo-container" aria-label="3K Kampüs Dashboard">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/img/3k-logo-transparent.png"
            alt="3K Kampüs"
            className="admin-logo-light"
          />
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/img/beyaz-logo.png"
            alt="3K Kampüs"
            className="admin-logo-dark"
          />
        </Link>
        <button
          type="button"
          className="admin-sidebar-toggle"
          onClick={() => {
            if (!isDesktop) {
              if (isOpen) onCloseMobile?.();
              else onToggle();
              return;
            }
            onToggle();
          }}
          aria-label={isOpen ? "Menüyü daralt" : "Menüyü genişlet"}
          aria-expanded={isOpen}
          title={isOpen ? "Daralt ([)" : "Genişlet ([)"}
        >
          {isOpen ? (
            <ChevronLeft size={16} strokeWidth={2.1} aria-hidden />
          ) : (
            <ChevronRight size={16} strokeWidth={2.1} aria-hidden />
          )}
        </button>
      </div>

      <nav className="sidebar-nav admin-nav-sidebar" aria-label="Yönetici navigasyonu">
        {/* Mobil çekmecede menü içi arama (Koç portalıyla aynı) */}
        {!isDesktop && isOpen && (
          <div className="admin-menu-search">
            <Search size={15} strokeWidth={2} aria-hidden />
            <input
              type="text"
              placeholder="Menüde ara"
              aria-label="Menüde ara"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                type="button"
                className="admin-menu-search-clear"
                aria-label="Aramayı temizle"
                onClick={() => setSearchQuery("")}
              >
                <X size={13} strokeWidth={2.2} aria-hidden />
              </button>
            )}
          </div>
        )}

        {isSearching && filteredNavItems.length === 0 ? (
          <div className="sidebar-search-empty">Eşleşen menü bulunamadı</div>
        ) : isOpen ? (
          <div className="admin-nav-groups">
            {groupedSections.map((group) => (
              <div key={group.key} className="admin-nav-section">
                <div className="admin-nav-section-title">{group.label}</div>
                <ul className="admin-nav-list">{group.items.map(renderNavItem)}</ul>
              </div>
            ))}
          </div>
        ) : (
          <ul className="admin-nav-list">{filteredNavItems.map(renderNavItem)}</ul>
        )}
      </nav>

      {/* Daraltılmış menü: alt menülü öğelerde buzlu cam uçan panel */}
      {!isOpen && hoveredItem && hoveredChildren && hoveredChildren.length > 0 && (
        <div
          className="submenu-tooltip visible"
          style={tooltipStyle}
          onMouseEnter={handleTooltipMouseEnter}
          onMouseLeave={handleTooltipMouseLeave}
        >
          <div className="submenu-tooltip-header">
            <span className="submenu-tooltip-title-icon">{hoveredItem.icon}</span>
            <span>{hoveredItem.label}</span>
          </div>
          <div className="submenu-tooltip-list">
            {renderFlyoutContent(hoveredChildren)}
          </div>
        </div>
      )}
    </aside>
  );
}
