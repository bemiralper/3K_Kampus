import { Suspense } from "react";
import type { Metadata } from "next";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import TemplatesHubClient from "@/components/communication/TemplatesHubClient";

export const metadata: Metadata = {
  title: "Şablonlar — 3K Kampüs",
};

export default function SablonlarPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Şablonlar yükleniyor…" />}>
      <TemplatesHubClient />
    </Suspense>
  );
}
