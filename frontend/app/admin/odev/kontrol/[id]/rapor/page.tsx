"use client";

import { OdevKontrolPathsProvider, ADMIN_ODEV_PATHS } from "@/components/odev/OdevKontrolPaths";
import OdevKontrolReportClient from "@/components/odev/OdevKontrolReportClient";
import "../../../admin-odev-tokens.css";
import "@/app/coach/odev/kontrol/odev-rapor-coach.css";

export default function OdevSonucRaporuPage() {
  return (
    <div className="admin-odev-scope">
      <OdevKontrolPathsProvider paths={ADMIN_ODEV_PATHS}>
        <OdevKontrolReportClient />
      </OdevKontrolPathsProvider>
    </div>
  );
}
