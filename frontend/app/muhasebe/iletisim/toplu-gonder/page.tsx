import { Suspense } from "react";

import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import BulkSendStudio from "@/components/bulk-send/BulkSendStudio";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Toplu Gönderim — Muhasebe",
};

export default function Page() {
  return (
    <Suspense fallback={<PageLoadingCard label="Toplu gönderim yükleniyor…" />}>
      <BulkSendStudio mode="muhasebe" />
    </Suspense>
  );
}
