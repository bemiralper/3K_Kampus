'use client';

import { useEffect } from 'react';
import Link from 'next/link';

export default function MisafirError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Deneme ogrencileri route error:', error);
  }, [error]);

  return (
    <section
      role="alert"
      style={{
        maxWidth: 560,
        margin: '48px auto',
        padding: '28px 24px',
        borderRadius: 20,
        border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.1))',
        background: 'var(--aura-glass-strong, #ffffff)',
        boxShadow: '0 16px 40px -18px rgba(15, 35, 68, 0.18)',
        textAlign: 'center',
      }}
    >
      <h2
        style={{
          margin: '0 0 8px',
          fontSize: 18,
          fontWeight: 700,
          color: 'var(--aura-text, #0f172a)',
        }}
      >
        Tek deneme kayıt sayfası yüklenemedi
      </h2>
      <p
        style={{
          margin: '0 0 20px',
          fontSize: 14,
          lineHeight: 1.5,
          color: 'var(--aura-muted, #64748b)',
        }}
      >
        Beklenmeyen bir hata oluştu. Lütfen tekrar deneyin veya öğrenci listesine dönün.
      </p>
      <div style={{ display: 'flex', justifyContent: 'center', gap: 10, flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={() => reset()}
          style={{
            padding: '10px 18px',
            borderRadius: 12,
            border: 'none',
            background: 'var(--aura-primary, #0262a7)',
            color: '#fff',
            fontSize: 13,
            fontWeight: 600,
            cursor: 'pointer',
          }}
        >
          Tekrar Dene
        </button>
        <Link
          href="/ogrenciler"
          style={{
            padding: '10px 18px',
            borderRadius: 12,
            border: '1px solid var(--aura-border, rgba(15, 35, 68, 0.12))',
            color: 'var(--aura-text, #0f172a)',
            fontSize: 13,
            fontWeight: 600,
            textDecoration: 'none',
          }}
        >
          Öğrenci Listesi
        </Link>
      </div>
    </section>
  );
}
