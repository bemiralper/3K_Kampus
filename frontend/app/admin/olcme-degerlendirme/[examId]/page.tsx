'use client';

import { useParams } from 'next/navigation';
import ExamWorkspace from '../../../../components/olcme/workspace/shell/ExamWorkspace';

export default function ExamDetailPage() {
  const params = useParams();
  const examId = Number(params.examId);
  return <ExamWorkspace examId={examId} />;
}
