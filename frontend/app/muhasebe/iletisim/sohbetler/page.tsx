import { Suspense } from "react";

import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import MuhasebeSohbetlerContent from "./MuhasebeSohbetlerContent";
import "@/components/chat/chat-page.css";

export const metadata = {
  title: "Sohbetler | 3K Kampüs",
};

export default function MuhasebeSohbetlerPage() {
  return (
    <div className="chat-page">
      <Suspense fallback={<PageLoadingCard label="Sohbetler yükleniyor…" />}>
        <MuhasebeSohbetlerContent />
      </Suspense>
    </div>
  );
}
