"use client";

import React, { Suspense, useEffect, useState } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { useRouter, useSearchParams } from "next/navigation";
import { BarChart3, Building2, Link2 } from "lucide-react";
import { subscribeResourcesChanged } from "@/lib/resources-events";
import AnalizPanel from "./components/AnalizPanel";
import YayinevleriPanel from "./components/YayinevleriPanel";
import EslestirmePanel from "./components/EslestirmePanel";
import "../kaynaklar/kaynaklar.css";

type MainTab = "analiz" | "yayinevleri" | "eslestirme";

const TABS: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
  { id: "analiz", label: "Analizler", icon: <BarChart3 size={15} strokeWidth={2.1} aria-hidden /> },
  { id: "yayinevleri", label: "Yayınevleri", icon: <Building2 size={15} strokeWidth={2.1} aria-hidden /> },
  { id: "eslestirme", label: "Yayınevi Eşleştirme", icon: <Link2 size={15} strokeWidth={2.1} aria-hidden /> },
];

function normalizeTab(raw: string | null): MainTab {
  if (raw === "yayinevleri" || raw === "eslestirme" || raw === "analiz") return raw;
  return "analiz";
}

function HubInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const [tab, setTab] = useState<MainTab>(() => normalizeTab(searchParams.get("tab")));
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    setTab(normalizeTab(searchParams.get("tab")));
  }, [searchParams]);

  useEffect(() => {
    const bump = () => setRefreshKey((k) => k + 1);
    const unsub = subscribeResourcesChanged(bump);
    const onFocus = () => bump();
    window.addEventListener("focus", onFocus);
    const onVis = () => {
      if (document.visibilityState === "visible") bump();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      unsub();
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  const switchTab = (next: MainTab) => {
    setTab(next);
    const qs = next === "analiz" ? "" : `?tab=${next}`;
    router.replace(`/admin/odev/analizler${qs}`, { scroll: false });
  };

  return (
    <div className="ka-scope">
      <header className="ka-topbar">
        <div className="ka-topbar-brand">
          <h1 className="ka-topbar-title">Kaynak Analizleri</h1>
          <p className="ka-topbar-sub">
            Kullanım analizleri, yayınevi kataloğu ve toplu eşleştirme
          </p>
        </div>

        <nav className="ka-mode-seg" role="tablist" aria-label="Kaynak Analizleri görünümleri">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`ka-mode-btn${tab === t.id ? " is-active" : ""}`}
              onClick={() => switchTab(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      </header>

      {tab === "analiz" && <AnalizPanel refreshKey={refreshKey} onSwitchTab={switchTab} />}
      {tab === "yayinevleri" && <YayinevleriPanel refreshKey={refreshKey} />}
      {tab === "eslestirme" && <EslestirmePanel refreshKey={refreshKey} />}
    </div>
  );
}

export default function KaynakYonetimHubPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Kaynak analizleri yükleniyor…" />}>
      <HubInner />
    </Suspense>
  );
}
