import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import StudentPortalClientLayout from '@/components/student/StudentPortalClientLayout';
import './ogrenci.css';

export const metadata: Metadata = {
  title: '3K Kampüs — Öğrenci Portalı',
  description: '3K Kampüs Öğrenci Portalı: Ders programı, odak sayacı, sınav analizi ve koçluk.',
  manifest: '/student-manifest.webmanifest',
  appleWebApp: {
    capable: true,
    title: '3K Öğrenci',
    statusBarStyle: 'default',
  },
  icons: {
    apple: '/icons/student-192.png?v=2',
  },
};

export default function StudentPortalLayout({ children }: { children: ReactNode }) {
  return <StudentPortalClientLayout>{children}</StudentPortalClientLayout>;
}
