"use client";

import { OdevPaketleriPageContent } from "@/components/odev/OdevPaketleriContent";
import "../admin-odev-tokens.css";
import "@/app/coach/odev/paketler/odev-paketleri-coach.css";

export default function OdevPaketleriPage() {
  return (
    <div className="admin-odev-scope admin-paketler-page">
      <OdevPaketleriPageContent verBasePath="/admin/odev/ver" />
    </div>
  );
}
