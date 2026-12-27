'use client';

import { Suspense } from 'react';
import OdevVerWizard from '@/components/odev/OdevVerWizard';
import '../admin-odev-tokens.css';
import '@/app/coach/odev/ver/odev-ver-coach.css';

export default function OdevVerPage() {
  return (
    <div className="admin-odev-scope admin-odev-ver-scope">
      <Suspense fallback={<div style={{ padding: 24 }}>Yükleniyor…</div>}>
        <OdevVerWizard variant="admin" />
      </Suspense>
    </div>
  );
}
