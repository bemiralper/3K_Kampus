import { Suspense } from "react";

import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import CampaignExplorer from "@/components/bulk-send/CampaignExplorer";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Gönderim Takibi — 3K Kampüs",
};

export default function Page() {
  return (
    <Suspense fallback={<PageLoadingCard label="Gönderim takibi yükleniyor…" />}>
      <CampaignExplorer mode="admin" />
    </Suspense>
  );
}
