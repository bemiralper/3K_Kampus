'use client';

import { Suspense } from 'react';
import AttendanceAnalyticsPage from '@/components/attendance/analytics/AttendanceAnalyticsPage';

export default function CoachAttendanceAnalyticsPage() {
  return (
    <Suspense fallback={<div style={{ padding: 24 }}>Yükleniyor…</div>}>
      <AttendanceAnalyticsPage portal="coach" />
    </Suspense>
  );
}
