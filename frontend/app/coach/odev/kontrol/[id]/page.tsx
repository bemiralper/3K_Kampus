"use client";

import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { OdevKontrolPathsProvider, COACH_ODEV_PATHS } from "@/components/odev/OdevKontrolPaths";
import OdevKontrolDetailClient from "@/components/odev/OdevKontrolDetailClient";
import "../odev-kontrol-coach.css";

export default function CoachOdevDetayPage() {
  return (
    <OdevKontrolPathsProvider paths={COACH_ODEV_PATHS}>
      <Suspense fallback={<PageLoadingCard label="Ödev detayı yükleniyor…" />}>
        <OdevKontrolDetailClient variant="coach" />
      </Suspense>
    </OdevKontrolPathsProvider>
  );
}
