"use client";

import { Suspense } from "react";
import { OdevKontrolPathsProvider, ADMIN_ODEV_PATHS } from "@/components/odev/OdevKontrolPaths";
import OdevKontrolListClient from "@/components/odev/OdevKontrolListClient";
import "../admin-odev-tokens.css";
import "@/app/coach/odev/kontrol/odev-kontrol-coach.css";

function OdevKontrolPageInner() {
  return (
    <div className="admin-odev-scope">
      <OdevKontrolPathsProvider paths={ADMIN_ODEV_PATHS}>
        <OdevKontrolListClient variant="admin" />
      </OdevKontrolPathsProvider>
    </div>
  );
}

export default function OdevKontrolPage() {
  return (
    <Suspense fallback={<div style={{ padding: 60, textAlign: "center" }}>Yükleniyor...</div>}>
      <OdevKontrolPageInner />
    </Suspense>
  );
}
