'use client';

import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import AttendanceAnalyticsPage from '@/components/attendance/analytics/AttendanceAnalyticsPage';

export default function CoachAttendanceAnalyticsPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Yoklama takibi yükleniyor…" />}>
      <AttendanceAnalyticsPage portal="coach" />
    </Suspense>
  );
}
