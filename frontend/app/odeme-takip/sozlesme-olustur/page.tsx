import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import SozlesmeOlusturClient from "./SozlesmeOlusturClient";

export default function SozlesmeOlusturPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Sözleşme oluşturma yükleniyor…" />}>
      <SozlesmeOlusturClient />
    </Suspense>
  );
}
