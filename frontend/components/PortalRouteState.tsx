'use client';

import { useEffect } from 'react';
import * as Sentry from '@sentry/nextjs';
import { RefreshCw, ShieldAlert } from 'lucide-react';
import { PageLoadingCard } from '@/components/ui/PageLoadingCard';
import { isChunkLoadError, reloadAfterChunkError } from '@/lib/chunk-load-error';

export function PortalLoading({ label = 'Sayfa yükleniyor…' }: { label?: string }) {
  return <PageLoadingCard label={label} />;
}

export function PortalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const isChunkOrCache = isChunkLoadError(error.message || '', error.stack || '');

  useEffect(() => {
    if (isChunkOrCache) {
      reloadAfterChunkError();
      return;
    }
    Sentry.captureException(error);
  }, [error, isChunkOrCache]);

  const handleRetry = () => {
    if (isChunkOrCache) {
      reloadAfterChunkError({ force: true });
      return;
    }
    reset();
  };

  return (
    <div
      role="alert"
      style={{
        display: 'grid',
        placeItems: 'center',
        minHeight: '46vh',
        padding: 24,
      }}
    >
      <div
        style={{
          width: 'min(420px, 100%)',
          padding: '24px 22px',
          borderRadius: 18,
          border: '1px solid rgba(15, 35, 68, 0.1)',
          background: 'var(--aura-glass-bg, #ffffff)',
          textAlign: 'center',
          boxShadow: '0 14px 36px -22px rgba(15, 35, 68, 0.25)',
        }}
      >
        <div
          aria-hidden="true"
          style={{
            width: 42,
            height: 42,
            margin: '0 auto 12px',
            borderRadius: 12,
            display: 'grid',
            placeItems: 'center',
            background: isChunkOrCache ? 'rgba(0, 97, 166, 0.12)' : 'rgba(220, 38, 38, 0.12)',
            color: isChunkOrCache ? '#0061a6' : '#dc2626',
          }}
        >
          {isChunkOrCache ? <RefreshCw size={18} /> : <ShieldAlert size={18} />}
        </div>
        <h2 style={{ margin: '0 0 6px', fontSize: 16, fontWeight: 800 }}>
          {isChunkOrCache ? 'Uygulama güncellendi' : 'Sayfa yüklenemedi'}
        </h2>
        <p style={{ margin: '0 0 16px', fontSize: 13, lineHeight: 1.5, color: '#64748b' }}>
          {isChunkOrCache
            ? 'Yeni sürüm yayında. Devam etmek için sayfayı yenileyin.'
            : error.message || 'Beklenmeyen bir sorun oluştu.'}
        </p>
        <button
          type="button"
          onClick={handleRetry}
          style={{
            appearance: 'none',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            height: 36,
            padding: '0 16px',
            borderRadius: 999,
            border: 0,
            background: 'linear-gradient(135deg, #0061a6 0%, #0284c7 100%)',
            color: '#fff',
            fontSize: 13,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          <RefreshCw size={14} aria-hidden="true" />
          <span>{isChunkOrCache ? 'Sayfayı yenile' : 'Tekrar dene'}</span>
        </button>
      </div>
    </div>
  );
}
