"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BellRing, Cake, FileText, ShieldCheck } from "lucide-react";

import MetaSablonlarClient from "@/app/admin/iletisim/meta-sablonlar/MetaSablonlarClient";
import SablonlarClient from "@/app/admin/iletisim/sablonlar/SablonlarClient";
import BildirimSablonlariClient from "@/app/admin/iletisim/bildirim-sablonlari/BildirimSablonlariClient";
import DogumGunuClient from "@/app/admin/iletisim/dogum-gunu/DogumGunuClient";
import { CommHubEmbedProvider } from "./CommHubTabs";
import { HUB_ACTIONS_SLOT_ID } from "./useHubActionsSlot";
import "./communication.css";
import "./templates-studio.css";

type TemplateHubTab = "meta" | "app" | "auto" | "birthday";

const TAB_ITEMS: { key: TemplateHubTab; label: string; shortLabel: string; icon: React.ReactNode }[] = [
  { key: "meta", label: "Meta Şablonları", shortLabel: "Meta", icon: <ShieldCheck size={15} strokeWidth={2} /> },
  { key: "app", label: "Mesaj Şablonları", shortLabel: "Mesaj", icon: <FileText size={15} strokeWidth={2} /> },
  { key: "auto", label: "Otomatik Bildirimler", shortLabel: "Otomatik", icon: <BellRing size={15} strokeWidth={2} /> },
  { key: "birthday", label: "Doğum Günü", shortLabel: "Doğum Günü", icon: <Cake size={15} strokeWidth={2} /> },
];

/**
 * Tek çatı Şablonlar Merkezi — Tek satır üst bar (sekmeler sol · aktif aksiyonlar sağ)
 * Eski bağlantılar (`?category=...` veya `?tab=...`) tam uyumludur.
 */
export default function TemplatesHubClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabsRef = useRef<HTMLDivElement | null>(null);

  const rawTab = searchParams.get("tab");
  const hasCategory = Boolean(searchParams.get("category"));
  const activeTab: TemplateHubTab =
    rawTab === "app"
      ? "app"
      : rawTab === "auto"
        ? "auto"
        : rawTab === "birthday"
          ? "birthday"
          : rawTab === "meta"
            ? "meta"
            : hasCategory
              ? "app"
              : "meta";

  useEffect(() => {
    const activeEl = tabsRef.current?.querySelector<HTMLButtonElement>('[aria-selected="true"]');
    activeEl?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [activeTab]);

  const onChange = (next: TemplateHubTab) => {
    router.replace(next === "meta" ? pathname : `${pathname}?tab=${next}`, { scroll: false });
  };

  return (
    <div className="ts-shell">
      <h1 className="sr-only">Şablonlar</h1>
      <div className="ts-topbar">
        <div
          ref={tabsRef}
          className="ts-tabs"
          role="tablist"
          aria-label="Şablon bölümleri"
        >
          {TAB_ITEMS.map((item) => {
            const isActive = item.key === activeTab;
            return (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`ts-tab${isActive ? " is-active" : ""}`}
                onClick={() => onChange(item.key)}
              >
                {item.icon}
                <span className="ts-tab-full">{item.label}</span>
                <span className="ts-tab-short">{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
        <div id={HUB_ACTIONS_SLOT_ID} className="ts-topbar-actions" />
      </div>

      <CommHubEmbedProvider>
        {activeTab === "meta" && <MetaSablonlarClient />}
        {activeTab === "app" && <SablonlarClient portal="admin" />}
        {activeTab === "auto" && <BildirimSablonlariClient portal="admin" />}
        {activeTab === "birthday" && <DogumGunuClient />}
      </CommHubEmbedProvider>
    </div>
  );
}
