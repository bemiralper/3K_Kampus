import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import BildirimSablonlariClient from "@/app/admin/iletisim/bildirim-sablonlari/BildirimSablonlariClient";

export default function CoachBildirimSablonlariPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Bildirim şablonları yükleniyor…" />}>
      <BildirimSablonlariClient portal="coach" />
    </Suspense>
  );
}
