'use client';

import { Suspense } from 'react';
import DevamTakip from '@/components/attendance/devam/DevamTakip';

export default function AttendanceFollowupAdminPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24 }}>Yükleniyor…</div>}>
      <DevamTakip />
    </Suspense>
  );
}
