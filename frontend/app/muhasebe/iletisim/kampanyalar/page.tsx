import { Suspense } from "react";

import CampaignExplorer from "@/components/bulk-send/CampaignExplorer";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Gönderim Takibi — Muhasebe",
};

export default function Page() {
  return (
    <Suspense fallback={<p className="comm-route-fallback">Gönderim takibi yükleniyor…</p>}>
      <CampaignExplorer mode="muhasebe" />
    </Suspense>
  );
}
