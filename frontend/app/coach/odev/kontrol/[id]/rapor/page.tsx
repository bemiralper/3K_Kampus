"use client";

import { useSearchParams } from "next/navigation";
import { OdevKontrolPathsProvider, COACH_ODEV_PATHS } from "@/components/odev/OdevKontrolPaths";
import CoachOdevRaporView from "@/components/coach/odev-rapor/CoachOdevRaporView";

export default function CoachOdevSonucRaporuPage() {
  const searchParams = useSearchParams();
  const printMode = searchParams.get("print") === "1";
  const orientation = searchParams.get("orientation") === "landscape" ? "landscape" : "portrait";

  return (
    <OdevKontrolPathsProvider paths={COACH_ODEV_PATHS}>
      <CoachOdevRaporView printMode={printMode} initialOrientation={orientation} />
    </OdevKontrolPathsProvider>
  );
}
