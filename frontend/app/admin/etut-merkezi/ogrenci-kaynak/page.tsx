import { Suspense } from 'react';
import { OgrenciKaynakView } from '@/components/etut-merkezi/OgrenciKaynakView';

export default function Page() {
  return (
    <Suspense fallback={<div style={{ padding: 24 }}>Yükleniyor…</div>}>
      <OgrenciKaynakView />
    </Suspense>
  );
}
