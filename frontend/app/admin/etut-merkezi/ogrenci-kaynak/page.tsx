import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { OgrenciKaynakView } from '@/components/etut-merkezi/OgrenciKaynakView';

export default function Page() {
  return (
    <Suspense fallback={<PageLoadingCard label="Öğrenci kaynakları yükleniyor…" />}>
      <OgrenciKaynakView />
    </Suspense>
  );
}
