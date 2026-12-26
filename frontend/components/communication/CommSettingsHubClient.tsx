"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Contact2, GitBranch, PhoneCall, Settings2 } from "lucide-react";

import WhatsAppHesaplariClient from "@/app/admin/iletisim/whatsapp-hesaplari/WhatsAppHesaplariClient";
import YonlendirmeClient from "@/app/admin/iletisim/yonlendirme/YonlendirmeClient";
import GoogleKisilerClient from "@/app/admin/iletisim/google-kisiler/GoogleKisilerClient";
import CommunicationPageShell from "./CommunicationPageShell";
import CommHubTabs, { CommHubEmbedProvider, type CommHubTabItem } from "./CommHubTabs";

type SettingsHubTab = "accounts" | "routing" | "google";

const TAB_ITEMS: CommHubTabItem<SettingsHubTab>[] = [
  { key: "accounts", label: "WhatsApp Hatları", icon: <PhoneCall size={15} /> },
  { key: "routing", label: "Yönlendirme Kuralları", icon: <GitBranch size={15} /> },
  { key: "google", label: "Google Kişiler", icon: <Contact2 size={15} /> },
];

/**
 * Tek çatı İletişim Ayarları merkezi: WhatsApp Hatları + Yönlendirme Kuralları + Google Kişiler.
 */
export default function CommSettingsHubClient() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const rawTab = searchParams.get("tab");
  const activeTab: SettingsHubTab =
    rawTab === "routing"
      ? "routing"
      : rawTab === "google"
        ? "google"
        : "accounts";

  const onChange = (next: SettingsHubTab) => {
    router.replace(next === "accounts" ? pathname : `${pathname}?tab=${next}`, { scroll: false });
  };

  return (
    <CommunicationPageShell
      title="İletişim Ayarları"
      subtitle="WhatsApp hatları, sohbet yönlendirme kuralları ve Google Kişiler senkronizasyonu"
      icon={<Settings2 size={20} strokeWidth={2} />}
      maxWidth="full"
      breadcrumbs={[
        { label: "İletişim", href: "/admin/iletisim/sohbetler" },
        { label: "Ayarlar" },
      ]}
    >
      <CommHubTabs
        items={TAB_ITEMS}
        active={activeTab}
        onChange={onChange}
        ariaLabel="İletişim ayar sekmeleri"
        idPrefix="comm-settings"
      />
      <CommHubEmbedProvider>
        <div
          role="tabpanel"
          id={`comm-settings-panel-${activeTab}`}
          aria-labelledby={`comm-settings-tab-${activeTab}`}
        >
          {activeTab === "accounts" && <WhatsAppHesaplariClient />}
          {activeTab === "routing" && <YonlendirmeClient />}
          {activeTab === "google" && <GoogleKisilerClient />}
        </div>
      </CommHubEmbedProvider>
    </CommunicationPageShell>
  );
}
