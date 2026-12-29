'use client';

import { Suspense } from 'react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import OdevVerWizard from '@/components/odev/OdevVerWizard';
import './odev-ver-coach.css';

export default function CoachOdevVerPage() {
  return (
    <Suspense fallback={<PageLoadingCard label="Ödev sihirbazı yükleniyor…" />}>
      <OdevVerWizard variant="coach" />
    </Suspense>
  );
}
