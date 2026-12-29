import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import SablonlarClient from "@/app/admin/iletisim/sablonlar/SablonlarClient";
import "@/components/communication/communication.css";

export default function MuhasebeSablonlarPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Şablonlar yükleniyor…" />}>
      <SablonlarClient portal="muhasebe" />
    </Suspense>
  );
}
