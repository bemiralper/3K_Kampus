"use client";

import { useState } from "react";
import Link from "next/link";
import { Activity, ArrowLeft, Briefcase, ShieldCheck } from "lucide-react";
import { usePersonelPath } from "@/components/personel/PersonelPathProvider";
import {
  PersonelDetay,
  PersonelGorevlendirme,
  AktiviteLog,
  PersonelStats,
  TabType,
} from "../types";
import PersonelProfilKart from "./PersonelProfilKart";
import GorevlendirmelerTab from "./tabs/GorevlendirmelerTab";
import HesapTab from "./tabs/HesapTab";
import AktiviteTab from "./tabs/AktiviteTab";
import "../../personel-aura.css";

interface PersonelDetayClientProps {
  data: PersonelDetay;
  gorevlendirmeler: PersonelGorevlendirme[];
  aktiviteler: AktiviteLog[];
  stats: PersonelStats;
  onRefresh: () => void;
}

const TABS: { id: TabType; label: string; icon: typeof Briefcase }[] = [
  { id: "gorevlendirmeler", label: "Görevlendirmeler", icon: Briefcase },
  { id: "hesap", label: "Hesap Bilgileri", icon: ShieldCheck },
  { id: "aktivite", label: "Aktivite Geçmişi", icon: Activity },
];

export default function PersonelDetayClient({
  data,
  gorevlendirmeler,
  aktiviteler,
  stats,
  onRefresh,
}: PersonelDetayClientProps) {
  const { basePath } = usePersonelPath();
  const [activeTab, setActiveTab] = useState<TabType>("gorevlendirmeler");

  return (
    <div className="prs-page">
      {/* Minimal Top Navigation */}
      <div className="prs-topbar">
        <Link href={basePath} className="prs-back-link">
          <ArrowLeft size={16} />
          <span>Personeller</span>
        </Link>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          {data.kurum?.ad ? (
            <span className="prs-badge is-neutral">{data.kurum.ad}</span>
          ) : null}
          {data.sube?.ad ? (
            <span className="prs-badge is-info">{data.sube.ad}</span>
          ) : null}
        </div>
      </div>

      {/* Compact Horizontal Hero Banner */}
      <PersonelProfilKart
        data={data}
        activeDutyCount={gorevlendirmeler.filter((g) => g.aktif_mi).length}
      />

      {/* Tabbed Glass Panel */}
      <section className="prsd-tabs-card" aria-label="Personel detay sekmeleri">
        <div className="prsd-tabs-bar" role="tablist" aria-label="Detay sekmeleri">
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`prsd-tab-btn ${isActive ? "is-active" : ""}`}
                onClick={() => setActiveTab(tab.id)}
              >
                <Icon size={16} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="prsd-tab-body" role="tabpanel">
          {activeTab === "gorevlendirmeler" ? (
            <GorevlendirmelerTab
              gorevlendirmeler={gorevlendirmeler}
              personelId={data.id}
              onRefresh={onRefresh}
            />
          ) : null}
          {activeTab === "hesap" ? (
            <HesapTab data={data} onRefresh={onRefresh} />
          ) : null}
          {activeTab === "aktivite" ? (
            <AktiviteTab aktiviteler={aktiviteler} stats={stats} />
          ) : null}
        </div>
      </section>
    </div>
  );
}
