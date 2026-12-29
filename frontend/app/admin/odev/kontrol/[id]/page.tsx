"use client";

import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { OdevKontrolPathsProvider, ADMIN_ODEV_PATHS } from "@/components/odev/OdevKontrolPaths";
import OdevKontrolDetailClient from "@/components/odev/OdevKontrolDetailClient";
import "../../admin-odev-tokens.css";
import "@/app/coach/odev/kontrol/odev-kontrol-coach.css";

export default function OdevDetayPage() {
  return (
    <div className="admin-odev-scope">
      <OdevKontrolPathsProvider paths={ADMIN_ODEV_PATHS}>
        <Suspense fallback={<PageLoadingCard label="Ödev detayı yükleniyor…" />}>
          <OdevKontrolDetailClient />
        </Suspense>
      </OdevKontrolPathsProvider>
    </div>
  );
}
