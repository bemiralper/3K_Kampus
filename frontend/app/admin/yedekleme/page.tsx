import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import YedeklemeClient from '@/components/yedekleme/YedeklemeClient';

export const metadata: Metadata = {
  title: 'Yedekleme',
};

export default function YedeklemePage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Yedekleme yükleniyor…" />}>
      <YedeklemeClient />
    </Suspense>
  );
}
