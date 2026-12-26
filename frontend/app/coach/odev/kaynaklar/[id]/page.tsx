"use client";

import { KaynakPathProvider } from "@/components/kaynak/KaynakPathProvider";
import BookStructurePageClient from "@/app/admin/odev/kaynaklar/components/BookStructurePageClient";
import "../kaynaklar-coach.css";

export default function CoachKaynakKitapYapiPage() {
  return (
    <div className="coach-kaynak-page">
      <KaynakPathProvider basePath="coach">
        <BookStructurePageClient />
      </KaynakPathProvider>
    </div>
  );
}
