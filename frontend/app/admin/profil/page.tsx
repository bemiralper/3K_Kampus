import { Suspense } from "react";
import { PageLoadingCard } from "@/components/ui/PageLoadingCard";
import AdminProfilClient from "./AdminProfilClient";

export default function AdminProfilPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Yönetici profili yükleniyor…" />}>
      <AdminProfilClient />
    </Suspense>
  );
}
