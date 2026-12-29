import { Suspense } from "react";

import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import CoachSohbetlerContent from "./CoachSohbetlerContent";
import "@/app/coach/coach.css";
import "@/components/chat/chat-page.css";

export const metadata = {
  title: "Sohbetler | 3K Kampüs",
};

export default function CoachSohbetlerPage() {
  return (
    <div className="chat-page chat-page--coach">
      <Suspense fallback={<PageLoadingCard label="Sohbetler yükleniyor…" />}>
        <CoachSohbetlerContent />
      </Suspense>
    </div>
  );
}
