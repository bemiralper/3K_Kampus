import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import CoachOgrencilerClient from "./CoachOgrencilerClient";

export default function CoachOgrencilerPage() {
  return (
    <Suspense
      fallback={
        <div className="coach-page">
          <PageLoadingCard label="Öğrenciler yükleniyor…" />
        </div>
      }
    >
      <CoachOgrencilerClient />
    </Suspense>
  );
}
