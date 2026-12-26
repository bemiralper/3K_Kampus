import { Suspense } from "react";
import type { Metadata } from "next";
import CommSettingsHubClient from "@/components/communication/CommSettingsHubClient";

export const metadata: Metadata = {
  title: "İletişim Ayarları — 3K Kampüs",
};

export default function WhatsAppHesaplariPage() {
  return (
    <Suspense fallback={<p className="comm-route-fallback">Ayarlar yükleniyor…</p>}>
      <CommSettingsHubClient />
    </Suspense>
  );
}
