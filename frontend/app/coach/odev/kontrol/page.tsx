"use client";

import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import { OdevKontrolPathsProvider, COACH_ODEV_PATHS } from "@/components/odev/OdevKontrolPaths";
import OdevKontrolListClient from "@/components/odev/OdevKontrolListClient";
import "./odev-kontrol-coach.css";

function CoachOdevKontrolPageInner() {
  return (
    <OdevKontrolPathsProvider paths={COACH_ODEV_PATHS}>
      <OdevKontrolListClient variant="coach" />
    </OdevKontrolPathsProvider>
  );
}

export default function CoachOdevKontrolPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Ödev kontrol listesi yükleniyor…" />}>
      <CoachOdevKontrolPageInner />
    </Suspense>
  );
}
