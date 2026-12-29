import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import Student360Client from './Student360Client';

interface PageProps {
  params: { id: string };
}

function Student360Fallback() {
  return (
    <div className="s360w-page">
      <PageLoadingCard label="Öğrenci profili yükleniyor…" />
    </div>
  );
}

export default function CoachStudent360Page({ params }: PageProps) {
  const studentId = Number(params.id);

  if (!Number.isFinite(studentId) || studentId <= 0) {
    return (
      <div className="coach-error-banner" style={{ margin: 24 }}>
        Geçersiz öğrenci kimliği.
      </div>
    );
  }

  return (
    <Suspense fallback={<Student360Fallback />}>
      <Student360Client studentId={studentId} />
    </Suspense>
  );
}
