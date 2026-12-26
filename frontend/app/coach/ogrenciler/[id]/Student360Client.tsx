'use client';

import StudentProfileV3 from '@/components/coach/student360-v3/StudentProfileV3';
import '@/app/coach/coach.css';

export default function Student360Client({ studentId }: { studentId: number }) {
  return <StudentProfileV3 studentId={studentId} />;
}
