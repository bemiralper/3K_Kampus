import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import OdemeTakipClient from "./OdemeTakipClient";

export default function OdemeTakipPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Ödeme takip yükleniyor…" />}>
      <OdemeTakipClient />
    </Suspense>
  );
}
