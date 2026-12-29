import { Suspense } from "react";

import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import AdminSohbetlerContent from "./AdminSohbetlerContent";
import "@/components/chat/chat-page.css";

export const metadata = {
  title: "Sohbetler | 3K Kampüs",
};

export default function AdminSohbetlerPage() {
  return (
    <div className="chat-page">
      <Suspense fallback={<PageLoadingCard label="Sohbetler yükleniyor…" />}>
        <AdminSohbetlerContent />
      </Suspense>
    </div>
  );
}
