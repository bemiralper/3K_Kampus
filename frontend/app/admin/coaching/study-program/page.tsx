'use client';

import { Suspense, useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import StudyProgramEditor from '@/components/coaching/study-program/StudyProgramEditor';

function StudyProgramPageInner() {
  const searchParams = useSearchParams();
  const studentId = useMemo(() => {
    const raw = searchParams.get('student_id') || searchParams.get('student');
    if (!raw) return undefined;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : undefined;
  }, [searchParams]);
  const weekStart = searchParams.get('week_start') || undefined;
  const weekEnd = searchParams.get('week_end') || undefined;
  const homeworkId = useMemo(() => {
    const raw = searchParams.get('homework_id') || searchParams.get('assignment_id');
    if (!raw) return undefined;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : undefined;
  }, [searchParams]);

  return (
    <StudyProgramEditor
      lockedStudentId={studentId}
      initialWeekStart={weekStart}
      initialWeekEnd={weekEnd}
      initialHomeworkId={homeworkId}
    />
  );
}

export default function StudyProgramPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Çalışma programı yükleniyor…" />}>
      <StudyProgramPageInner />
    </Suspense>
  );
}
