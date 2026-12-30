"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  BookPlus,
  CalendarPlus,
  ClipboardPlus,
  Menu,
  MessageSquare,
  Moon,
  Plus,
  Search,
  Sun,
  UserPlus,
} from "lucide-react";
import { useAuth } from "@/lib/contexts/AuthContext";
import NotificationBell from "@/components/notification/NotificationBell";
import ContextSelector from "@/components/layout/ContextSelector";
import UserAccountDropdown from "@/components/profile/UserAccountDropdown";
import {
  MESAJLAR_HREF,
  buildAdminCommandPaletteItems,
  trLower,
  type CommandPaletteItem,
} from "@/components/layout/adminNavItems";
import { useAdminNavBadges } from "@/hooks/useAdminNavBadges";
import type { AdminTheme } from "@/hooks/useAdminTheme";
import "@/components/profile/profile-portal.css";

interface TopbarProps {
  onMenuClick: () => void;
  isMobile?: boolean;
  isSidebarOpen?: boolean;
  onSearchClick?: () => void;
  theme?: AdminTheme;
  onToggleTheme?: () => void;
}

// ─── Quick Action Items ───
const quickActions = [
  { label: "Yeni Öğrenci Kayıt", href: "/ogrenciler/yeni-kayit", Icon: UserPlus },
  { label: "Ödev Ver", href: "/admin/odev/ver", Icon: ClipboardPlus },
  { label: "Görüşme Ekle", href: "/admin/coaching/meetings", Icon: CalendarPlus },
  { label: "Kaynak Ekle", href: "/admin/odev/kaynaklar", Icon: BookPlus },
];

// ─── Arama sonuç tipleri ───
interface SearchStudent {
  id: number;
  ad: string;
  soyad: string;
  tam_ad: string;
  tc_kimlik_no: string;
  telefon: string;
  sinif_ad?: string;
  profil_foto?: string | null;
  veli_ad_soyad?: string;
  veli_telefon?: string;
}

interface SearchPersonel {
  id: number;
  ad: string;
  soyad: string;
  tam_ad: string;
  tc_kimlik_no: string;
  telefon: string;
  cep_telefon?: string;
  fotograf?: string;
}

function CommandPalette({
  isOpen,
  onClose,
  menuItems,
  theme,
  onToggleTheme,
}: {
  isOpen: boolean;
  onClose: () => void;
  menuItems: CommandPaletteItem[];
  theme: AdminTheme;
  onToggleTheme?: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [students, setStudents] = useState<SearchStudent[]>([]);
  const [personeller, setPersoneller] = useState<SearchPersonel[]>([]);
  const [loading, setLoading] = useState(false);
  const [allYearsCount, setAllYearsCount] = useState(0);
  const [searchingAllYears, setSearchingAllYears] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const router = useRouter();

  const normalizedQuery = trLower(query.trim());
  const filteredPages = useMemo(() => {
    if (!normalizedQuery) return [];
    return menuItems.filter(
      (item) =>
        trLower(item.label).includes(normalizedQuery) ||
        trLower(item.section).includes(normalizedQuery),
    );
  }, [menuItems, normalizedQuery]);

  const quickAccessItems = useMemo(() => menuItems.slice(0, 8), [menuItems]);

  const totalResults: Array<
    | { type: "student"; data: SearchStudent }
    | { type: "personel"; data: SearchPersonel }
    | { type: "page"; data: CommandPaletteItem }
  > = [
    ...students.map((s) => ({ type: "student" as const, data: s })),
    ...personeller.map((p) => ({ type: "personel" as const, data: p })),
    ...filteredPages.map((p) => ({ type: "page" as const, data: p })),
  ];

  const showQuickActions = !normalizedQuery;

  const getCtxHeaders = () => {
    const ctxHeaders: Record<string, string> = {};
    const kurumId = typeof window !== "undefined" ? localStorage.getItem("3k_active_kurum") : null;
    const subeId = typeof window !== "undefined" ? localStorage.getItem("3k_active_sube") : null;
    const eyId = typeof window !== "undefined" ? localStorage.getItem("3k_active_egitim_yili") : null;
    if (kurumId) ctxHeaders["X-Kurum-ID"] = kurumId;
    if (subeId) ctxHeaders["X-Sube-ID"] = subeId;
    if (eyId) ctxHeaders["X-EgitimYili-ID"] = eyId;
    return ctxHeaders;
  };

  const doSearch = useCallback(async (searchText: string, allYears = false) => {
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const q = encodeURIComponent(searchText.trim());
    const ctxHeaders = getCtxHeaders();
    const yearParam = allYears ? "&all_years=1" : "";

    setLoading(true);
    setAllYearsCount(0);

    try {
      const [studentRes, personelRes] = await Promise.allSettled([
        fetch(`/api/ogrenciler/api/list?q=${q}${yearParam}`, {
          credentials: "include",
          headers: ctxHeaders,
          signal: controller.signal,
        }),
        fetch(`/api/personel/api/list?q=${q}`, {
          credentials: "include",
          headers: ctxHeaders,
          signal: controller.signal,
        }),
      ]);

      if (controller.signal.aborted) return;

      if (studentRes.status === "fulfilled" && studentRes.value.ok) {
        const data = await studentRes.value.json();
        const ogrenciler = (data.ogrenciler || []).slice(0, 10);
        if (allYears && data.filter_mode === "tum_yillar") {
          ogrenciler.forEach((o: SearchStudent & { egitim_yili?: string }) => {
            if (o.egitim_yili) o.sinif_ad = `${o.sinif_ad || ""} (${o.egitim_yili})`.trim();
          });
        }
        setStudents(ogrenciler);
        if (data.all_years_count !== undefined && data.all_years_count > 0) {
          setAllYearsCount(data.all_years_count);
        }
      } else {
        setStudents([]);
      }

      if (personelRes.status === "fulfilled" && personelRes.value.ok) {
        const data = await personelRes.value.json();
        setPersoneller((data.personeller || []).slice(0, 10));
      } else {
        setPersoneller([]);
      }
    } catch {
      if (!controller.signal.aborted) {
        setStudents([]);
        setPersoneller([]);
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);

    if (!query.trim() || query.trim().length < 2) {
      if (abortRef.current) abortRef.current.abort();
      setStudents([]);
      setPersoneller([]);
      setAllYearsCount(0);
      setSearchingAllYears(false);
      setLoading(false);
      return;
    }

    setLoading(true);
    setSearchingAllYears(false);

    searchTimerRef.current = setTimeout(() => {
      void doSearch(query.trim());
    }, 250);

    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, [isOpen, query, doSearch]);

  const handleSearchAllYears = () => {
    setSearchingAllYears(true);
    setAllYearsCount(0);
    void doSearch(query.trim(), true);
  };

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      setStudents([]);
      setPersoneller([]);
      setAllYearsCount(0);
      setSearchingAllYears(false);
      setTimeout(() => inputRef.current?.focus(), 40);
    } else {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
      if (abortRef.current) abortRef.current.abort();
    }
  }, [isOpen]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query, students, personeller]);

  useEffect(() => {
    if (!isOpen) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handleGlobalKeyDown, true);
    return () => document.removeEventListener("keydown", handleGlobalKeyDown, true);
  }, [isOpen, onClose]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      const max = showQuickActions ? quickAccessItems.length - 1 : totalResults.length - 1;
      setSelectedIndex((prev) => Math.min(prev + 1, Math.max(0, max)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (showQuickActions) {
        const item = quickAccessItems[selectedIndex];
        if (item) {
          router.push(item.href);
          onClose();
        }
      } else if (totalResults[selectedIndex]) {
        const r = totalResults[selectedIndex];
        if (r.type === "student") router.push(`/ogrenciler/${r.data.id}`);
        else if (r.type === "personel") router.push(`/personel/${r.data.id}`);
        else router.push(r.data.href);
        onClose();
      }
    }
  };

  if (!isOpen) return null;

  let flatIdx = 0;

  return (
    <div className="cmd-overlay" onClick={onClose} role="dialog" aria-modal="true" aria-label="Hızlı arama">
      <div className="cmd-palette" onClick={(e) => e.stopPropagation()}>
        <div className="cmd-input-wrapper">
          <Search size={18} strokeWidth={2} aria-hidden />
          <input
            ref={inputRef}
            type="text"
            placeholder="Öğrenci, personel, TC, veli veya sayfa ara..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            className="cmd-input"
          />
          {loading && <span className="cmd-spinner" />}
          <kbd className="cmd-kbd">ESC</kbd>
        </div>

        <div className="cmd-results">
          {showQuickActions && (
            <>
              <div className="cmd-section">
                <div className="cmd-section-title">Hızlı Erişim</div>
                {quickAccessItems.map((item, idx) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`cmd-item${idx === selectedIndex ? " selected" : ""}`}
                    onClick={() => {
                      router.push(item.href);
                      onClose();
                    }}
                    onMouseEnter={() => setSelectedIndex(idx)}
                  >
                    <span className="cmd-item-label">{item.label}</span>
                    <span className="cmd-item-section">{item.section}</span>
                    <span className="cmd-item-hint">↵</span>
                  </button>
                ))}
              </div>
              {onToggleTheme && (
                <div className="cmd-section cmd-section-theme">
                  <button
                    type="button"
                    className="cmd-item"
                    onClick={() => {
                      onToggleTheme();
                      onClose();
                    }}
                  >
                    {theme === "dark" ? <Sun size={15} strokeWidth={2} aria-hidden /> : <Moon size={15} strokeWidth={2} aria-hidden />}
                    <span className="cmd-item-label">
                      {theme === "dark" ? "Açık temaya geç" : "Koyu temaya geç"}
                    </span>
                    <span className="cmd-item-section">Tema</span>
                  </button>
                </div>
              )}
            </>
          )}

          {!showQuickActions && (
            <>
              {students.length > 0 && (
                <div className="cmd-section">
                  <div className="cmd-section-title">
                    Öğrenciler ({students.length}){searchingAllYears ? " — Tüm Yıllar" : ""}
                  </div>
                  {students.map((student) => {
                    const idx = flatIdx++;
                    return (
                      <button
                        key={`s-${student.id}`}
                        type="button"
                        className={`cmd-item cmd-item-person${idx === selectedIndex ? " selected" : ""}`}
                        onClick={() => {
                          router.push(`/ogrenciler/${student.id}`);
                          onClose();
                        }}
                        onMouseEnter={() => setSelectedIndex(idx)}
                      >
                        <div className="cmd-person-avatar cmd-avatar-student">
                          {student.profil_foto ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={student.profil_foto} alt="" className="cmd-person-photo" />
                          ) : (
                            <span>{student.ad?.[0]}{student.soyad?.[0]}</span>
                          )}
                        </div>
                        <div className="cmd-person-info">
                          <span className="cmd-person-name">{student.tam_ad}</span>
                          <span className="cmd-person-meta">
                            {student.tc_kimlik_no && <span>TC: {student.tc_kimlik_no}</span>}
                            {student.telefon && <span>{student.telefon}</span>}
                            {student.sinif_ad && <span>Sınıf: {student.sinif_ad}</span>}
                            {student.veli_ad_soyad && <span>Veli: {student.veli_ad_soyad}</span>}
                            {student.veli_telefon && <span>V.Tel: {student.veli_telefon}</span>}
                          </span>
                        </div>
                        <span className="cmd-item-hint">↵</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {personeller.length > 0 && (
                <div className="cmd-section">
                  <div className="cmd-section-title">Personel ({personeller.length})</div>
                  {personeller.map((p) => {
                    const idx = flatIdx++;
                    return (
                      <button
                        key={`p-${p.id}`}
                        type="button"
                        className={`cmd-item cmd-item-person${idx === selectedIndex ? " selected" : ""}`}
                        onClick={() => {
                          router.push(`/personel/${p.id}`);
                          onClose();
                        }}
                        onMouseEnter={() => setSelectedIndex(idx)}
                      >
                        <div className="cmd-person-avatar cmd-avatar-personel">
                          {p.fotograf ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={p.fotograf} alt="" className="cmd-person-photo" />
                          ) : (
                            <span>{p.ad?.[0]}{p.soyad?.[0]}</span>
                          )}
                        </div>
                        <div className="cmd-person-info">
                          <span className="cmd-person-name">{p.tam_ad}</span>
                          <span className="cmd-person-meta">
                            {p.tc_kimlik_no && <span>TC: {p.tc_kimlik_no}</span>}
                            {(p.cep_telefon || p.telefon) && <span>{p.cep_telefon || p.telefon}</span>}
                          </span>
                        </div>
                        <span className="cmd-item-hint">↵</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {filteredPages.length > 0 && (
                <div className="cmd-section">
                  <div className="cmd-section-title">Sayfalar ({filteredPages.length})</div>
                  {filteredPages.map((item) => {
                    const idx = flatIdx++;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        className={`cmd-item${idx === selectedIndex ? " selected" : ""}`}
                        onClick={() => {
                          router.push(item.href);
                          onClose();
                        }}
                        onMouseEnter={() => setSelectedIndex(idx)}
                      >
                        <span className="cmd-item-label">{item.label}</span>
                        <span className="cmd-item-section">{item.section}</span>
                        <span className="cmd-item-hint">↵</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {loading && students.length === 0 && personeller.length === 0 && filteredPages.length === 0 && (
                <div className="cmd-empty">
                  <span className="cmd-spinner-large" />
                  <span>Aranıyor...</span>
                </div>
              )}

              {!loading && totalResults.length === 0 && query.trim().length >= 2 && !searchingAllYears && (
                <div className="cmd-empty-block">
                  <div className="cmd-empty">Bu eğitim yılında sonuç bulunamadı</div>
                  <button type="button" className="cmd-all-years-btn" onClick={handleSearchAllYears}>
                    {allYearsCount > 0
                      ? `Geçmiş yıllarda ara (${allYearsCount} sonuç bulundu)`
                      : "Tüm yıllarda ara"}
                  </button>
                </div>
              )}

              {!loading && totalResults.length === 0 && query.trim().length >= 2 && searchingAllYears && (
                <div className="cmd-empty">Tüm yıllarda sonuç bulunamadı</div>
              )}

              {query.trim().length === 1 && (
                <div className="cmd-empty">En az 2 karakter girin...</div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Quick Actions Dropdown ───
function QuickActions() {
  const [show, setShow] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    if (!show) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        setShow(false);
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShow(false);
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [show]);

  return (
    <div className="quick-actions-wrapper" ref={ref}>
      <button
        type="button"
        className="quick-actions-btn"
        onClick={() => setShow((prev) => !prev)}
        title="Hızlı Eylemler"
        aria-label="Hızlı Eylemler"
        aria-expanded={show}
        aria-haspopup="menu"
      >
        <Plus size={18} strokeWidth={2.3} aria-hidden />
      </button>

      {show && (
        <div className="quick-actions-menu" role="menu">
          <div className="quick-actions-header">Hızlı Eylemler</div>
          {quickActions.map((action) => (
            <button
              key={action.href}
              type="button"
              role="menuitem"
              className="quick-actions-item"
              onClick={() => {
                router.push(action.href);
                setShow(false);
              }}
            >
              <span className="qa-icon">
                <action.Icon size={15} strokeWidth={2} aria-hidden />
              </span>
              <span className="qa-label">{action.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Topbar({
  onMenuClick,
  isMobile = false,
  isSidebarOpen = false,
  onSearchClick,
  theme = "light",
  onToggleTheme,
}: TopbarProps) {
  const { user, logout } = useAuth();
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [shortcutLabel, setShortcutLabel] = useState("⌘K");
  const { messages: unreadMessages } = useAdminNavBadges();

  const commandMenuItems = useMemo(() => buildAdminCommandPaletteItems(user), [user]);

  useEffect(() => {
    if (typeof navigator !== "undefined" && !/Mac|iPhone|iPad|iPod/i.test(navigator.platform)) {
      setShortcutLabel("Ctrl+K");
    }
  }, []);

  const openCommandPalette = useCallback(() => {
    setShowCommandPalette(true);
  }, []);

  // ⌘K / Ctrl+K (klavye düzeni & Caps Lock duyarsız, capture phase) + mobil alt nav "Ara"
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isK = e.key.toLowerCase() === "k" || e.code === "KeyK";
      if ((e.metaKey || e.ctrlKey) && !e.altKey && isK) {
        e.preventDefault();
        e.stopPropagation();
        setShowCommandPalette((prev) => !prev);
      }
    };
    const handleAdminSearch = () => openCommandPalette();
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("admin-open-command-palette", handleAdminSearch);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("admin-open-command-palette", handleAdminSearch);
    };
  }, [openCommandPalette]);

  const handleLogout = async () => {
    await logout();
  };

  return (
    <>
      <header className={`app-topbar${isMobile ? " app-topbar--stacked" : ""}`}>
        <div className="topbar-primary-row">
          <div className="topbar-left">
            <button
              className="sidebar-toggle-btn admin-topbar-mobile-menu"
              type="button"
              onClick={onMenuClick}
              aria-label={isSidebarOpen ? "Menüyü kapat" : "Menüyü aç"}
              aria-expanded={isSidebarOpen}
            >
              <Menu size={20} strokeWidth={2} aria-hidden />
            </button>

            {!isMobile && <ContextSelector />}
          </div>

          <div className="topbar-right">
            {isMobile ? (
              <button
                className="topbar-icon-btn admin-topbar-search-mobile"
                type="button"
                onClick={onSearchClick ?? openCommandPalette}
                aria-label="Ara"
                title={`Ara (${shortcutLabel})`}
              >
                <Search size={18} strokeWidth={2} aria-hidden />
              </button>
            ) : (
              <button
                className="cmd-trigger-btn"
                type="button"
                onClick={openCommandPalette}
                title={`Öğrenci veya sayfa ara (${shortcutLabel})`}
                aria-label={`Öğrenci veya sayfa ara ${shortcutLabel} — komut paletini aç`}
              >
                <Search size={15} strokeWidth={2} aria-hidden />
                <span className="cmd-trigger-text">Öğrenci veya sayfa ara…</span>
                <kbd className="cmd-trigger-kbd">{shortcutLabel}</kbd>
              </button>
            )}

            <div className="admin-topbar-hide-mobile">
              <QuickActions />
            </div>

            {onToggleTheme && (
              <button
                type="button"
                className="topbar-icon-btn admin-theme-toggle"
                onClick={onToggleTheme}
                aria-label={theme === "dark" ? "Açık temaya geç" : "Koyu temaya geç"}
                title={theme === "dark" ? "Açık tema" : "Koyu tema"}
              >
                {theme === "dark" ? <Sun size={18} strokeWidth={2} aria-hidden /> : <Moon size={18} strokeWidth={2} aria-hidden />}
              </button>
            )}

            <NotificationBell />

            <Link
              href={MESAJLAR_HREF}
              className="topbar-icon-btn admin-topbar-hide-mobile"
              aria-label="Sohbetler"
              title="Sohbetler"
            >
              <MessageSquare size={18} strokeWidth={1.9} aria-hidden />
              {unreadMessages > 0 && (
                <span className="notification-badge">
                  {unreadMessages > 99 ? "99+" : unreadMessages}
                </span>
              )}
            </Link>

            <UserAccountDropdown
              user={user}
              profileHref="/admin/profil"
              onLogout={handleLogout}
              theme={theme}
              onToggleTheme={onToggleTheme}
            />
          </div>
        </div>

        {isMobile && (
          <div className="topbar-context-row">
            <ContextSelector layout="mobile-bar" />
          </div>
        )}
      </header>

      <CommandPalette
        isOpen={showCommandPalette}
        onClose={() => setShowCommandPalette(false)}
        menuItems={commandMenuItems}
        theme={theme}
        onToggleTheme={onToggleTheme}
      />
    </>
  );
}
