import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import SistemYonetimiClient from '@/components/sistem-yonetimi/SistemYonetimiClient';

export default function SistemYonetimiPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Sistem Yönetimi yükleniyor…" />}>
      <SistemYonetimiClient />
    </Suspense>
  );
}
