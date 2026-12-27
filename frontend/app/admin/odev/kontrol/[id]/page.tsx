"use client";

import { Suspense } from "react";
import { OdevKontrolPathsProvider, ADMIN_ODEV_PATHS } from "@/components/odev/OdevKontrolPaths";
import OdevKontrolDetailClient from "@/components/odev/OdevKontrolDetailClient";
import "../../admin-odev-tokens.css";
import "@/app/coach/odev/kontrol/odev-kontrol-coach.css";

export default function OdevDetayPage() {
  return (
    <div className="admin-odev-scope">
      <OdevKontrolPathsProvider paths={ADMIN_ODEV_PATHS}>
        <Suspense fallback={<div style={{ padding: 24 }}>Yükleniyor…</div>}>
          <OdevKontrolDetailClient />
        </Suspense>
      </OdevKontrolPathsProvider>
    </div>
  );
}
