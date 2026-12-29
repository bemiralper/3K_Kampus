'use client';

import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import KutuphaneIzinClient from '@/components/kutuphane/izin/KutuphaneIzinClient';

export default function IzinlerPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Kütüphane izinleri yükleniyor…" />}>
      <KutuphaneIzinClient />
    </Suspense>
  );
}
