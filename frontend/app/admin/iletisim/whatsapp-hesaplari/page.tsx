import { Suspense } from "react";
import type { Metadata } from "next";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import CommSettingsHubClient from "@/components/communication/CommSettingsHubClient";

export const metadata: Metadata = {
  title: "İletişim Ayarları — 3K Kampüs",
};

export default function WhatsAppHesaplariPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Ayarlar yükleniyor…" />}>
      <CommSettingsHubClient />
    </Suspense>
  );
}
