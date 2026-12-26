import { Suspense } from "react";

import BulkSendStudio from "@/components/bulk-send/BulkSendStudio";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Toplu Gönderim — Muhasebe",
};

export default function Page() {
  return (
    <Suspense fallback={<p className="comm-route-fallback">Toplu gönderim yükleniyor…</p>}>
      <BulkSendStudio mode="muhasebe" />
    </Suspense>
  );
}
