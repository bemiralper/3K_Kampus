'use client';

import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import AttendanceAnalyticsPage from '@/components/attendance/analytics/AttendanceAnalyticsPage';

export default function AttendanceFollowupAdminPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Yoklama analitiği yükleniyor…" />}>
      <AttendanceAnalyticsPage portal="admin" />
    </Suspense>
  );
}
