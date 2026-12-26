"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  CalendarPlus,
  Moon,
  PlusCircle,
  Search,
  Sun,
  User as UserIcon,
} from "lucide-react";
import { COACH_NAV_ITEMS, canSeeCoachNavEntry } from "@/components/coach/coachNavItems";
import { useAuth } from "@/lib/contexts/AuthContext";
import { fetchCoachStudents, type CoachPortalStudent } from "@/lib/coach-api";
import type { CoachTheme } from "@/hooks/useCoachTheme";

type PaletteItem = {
  id: string;
  section: "Hızlı İşlemler" | "Sayfalar" | "Öğrenciler";
  label: string;
  hint?: string;
  icon: ReactNode;
  run: () => void;
};

type Props = {
  open: boolean;
  onClose: () => void;
  theme: CoachTheme;
  onToggleTheme: () => void;
};

export default function CoachCommandPalette({ open, onClose, theme, onToggleTheme }: Props) {
  const router = useRouter();
  const { user } = useAuth();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [students, setStudents] = useState<CoachPortalStudent[]>([]);
  const [studentsLoaded, setStudentsLoaded] = useState(false);

  // Öğrenci listesini ilk açılışta tembel yükle (sayfa açılışını yavaşlatmaz)
  useEffect(() => {
    if (!open || studentsLoaded) return;
    let cancelled = false;
    void fetchCoachStudents()
      .then((res) => {
        if (!cancelled && res.success && res.data) {
          setStudents(res.data);
        }
      })
      .finally(() => {
        if (!cancelled) setStudentsLoaded(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, studentsLoaded]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActiveIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const items = useMemo<PaletteItem[]>(() => {
    const go = (href: string) => {
      onClose();
      router.push(href);
    };

    const quick: PaletteItem[] = [
      {
        id: "qa-homework",
        section: "Hızlı İşlemler",
        label: "Yeni Ödev Ver",
        hint: "Ödev oluşturma ekranı",
        icon: <PlusCircle size={16} strokeWidth={1.9} />,
        run: () => go("/coach/odev/ver"),
      },
      {
        id: "qa-meeting",
        section: "Hızlı İşlemler",
        label: "Görüşme Planla",
        hint: "Öğrenci / veli görüşmeleri",
        icon: <CalendarPlus size={16} strokeWidth={1.9} />,
        run: () => go("/coach/gorusmeler"),
      },
      {
        id: "qa-theme",
        section: "Hızlı İşlemler",
        label: theme === "dark" ? "Açık Moda Geç" : "Karanlık Moda Geç",
        hint: "Görünüm teması",
        icon: theme === "dark" ? <Sun size={16} strokeWidth={1.9} /> : <Moon size={16} strokeWidth={1.9} />,
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
    ];

    const pages: PaletteItem[] = [];
    for (const entry of COACH_NAV_ITEMS) {
      if (!canSeeCoachNavEntry(entry, user)) continue;
      if (entry.children?.length) {
        for (const child of entry.children) {
          if (!canSeeCoachNavEntry(child, user)) continue;
          pages.push({
            id: `page-${child.id}`,
            section: "Sayfalar",
            label: child.label,
            hint: entry.label,
            icon: entry.icon,
            run: () => go(child.href),
          });
        }
      } else {
        pages.push({
          id: `page-${entry.id}`,
          section: "Sayfalar",
          label: entry.label,
          hint: "Koçluk",
          icon: entry.icon,
          run: () => go(entry.href),
        });
      }
    }

    const studentItems: PaletteItem[] = students.map((st) => ({
      id: `st-${st.id}`,
      section: "Öğrenciler",
      label: st.tam_ad,
      hint: st.sinif || "Öğrenci 360",
      icon: <UserIcon size={16} strokeWidth={1.9} />,
      run: () => go(`/coach/ogrenciler/${st.id}`),
    }));

    const q = query.trim().toLocaleLowerCase("tr");
    if (!q) {
      return [...quick, ...pages.slice(0, 8), ...studentItems.slice(0, 4)];
    }

    const match = (item: PaletteItem) =>
      item.label.toLocaleLowerCase("tr").includes(q) ||
      (item.hint ?? "").toLocaleLowerCase("tr").includes(q);

    return [
      ...quick.filter(match),
      ...pages.filter(match),
      ...studentItems.filter(match).slice(0, 8),
    ];
  }, [user, students, query, router, onClose, theme, onToggleTheme]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i + 1) % items.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
      } else if (e.key === "Enter" && items[activeIndex]) {
        e.preventDefault();
        items[activeIndex].run();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, items, activeIndex, onClose]);

  const sections = ["Hızlı İşlemler", "Sayfalar", "Öğrenciler"] as const;

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="coach-cmd-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          role="dialog"
          aria-modal="true"
          aria-label="Hızlı arama ve komut paleti"
        >
          <motion.div
            className="coach-cmd-modal"
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="coach-cmd-input-row">
              <Search size={18} strokeWidth={2} className="coach-cmd-search-icon" aria-hidden />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Öğrenci, sayfa veya işlem ara…"
                className="coach-cmd-input"
              />
              <kbd className="coach-cmd-esc" onClick={onClose}>
                ESC
              </kbd>
            </div>

            <div className="coach-cmd-body">
              {items.length === 0 ? (
                <div className="coach-cmd-empty">Sonuç bulunamadı.</div>
              ) : (
                sections.map((section) => {
                  const group = items
                    .map((item, idx) => ({ item, idx }))
                    .filter(({ item }) => item.section === section);
                  if (!group.length) return null;
                  return (
                    <div key={section} className="coach-cmd-group">
                      <div className="coach-cmd-group-title">{section}</div>
                      {group.map(({ item, idx }) => (
                        <button
                          key={item.id}
                          type="button"
                          className={`coach-cmd-item${idx === activeIndex ? " is-active" : ""}`}
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={item.run}
                        >
                          <span className="coach-cmd-item-icon">{item.icon}</span>
                          <span className="coach-cmd-item-label">{item.label}</span>
                          {item.hint && <span className="coach-cmd-item-hint">{item.hint}</span>}
                          <ArrowRight size={14} className="coach-cmd-item-arrow" aria-hidden />
                        </button>
                      ))}
                    </div>
                  );
                })
              )}
            </div>

            <div className="coach-cmd-footer">
              <span>
                <kbd>↑</kbd> <kbd>↓</kbd> gezin
              </span>
              <span>
                <kbd>↵</kbd> aç
              </span>
              <span>
                <kbd>ESC</kbd> kapat
              </span>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
