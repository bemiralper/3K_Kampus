'use client';

import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import './UpdateNotifier.css';

const POLL_INTERVAL_MS = 3 * 60 * 1000;

declare global {
  interface Window {
    __lmsUpdateAvailable?: boolean;
  }
}

export default function UpdateNotifier({ initialVersion }: { initialVersion: string }) {
  const [updateReady, setUpdateReady] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (!initialVersion || initialVersion === 'dev') return;

    let cancelled = false;

    const checkVersion = async () => {
      try {
        const res = await fetch(`/version?_=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = (await res.json()) as { version?: string };
        const serverVersion = (data?.version || '').trim();
        if (!serverVersion || serverVersion === 'dev' || serverVersion === initialVersion) return;
        if (!cancelled) {
          window.__lmsUpdateAvailable = true;
          setUpdateReady(true);
        }
      } catch {
        /* Ağ geçici koptuysa sessizce yoksay */
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkVersion();
      }
    };

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void checkVersion();
      }
    }, POLL_INTERVAL_MS);

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onVisibility);
    };
  }, [initialVersion]);

  if (!updateReady || dismissed) return null;

  const handleReload = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('_r', Date.now().toString());
    window.location.replace(url.toString());
  };

  return (
    <div className="lms-update-banner" role="status" aria-live="polite">
      <span className="lms-update-dot" aria-hidden="true" />
      <span className="lms-update-text">Yeni güncelleme hazır.</span>
      <button type="button" className="lms-update-btn" onClick={handleReload}>
        <RefreshCw size={13} aria-hidden="true" />
        <span>Yenile</span>
      </button>
      <button
        type="button"
        className="lms-update-close"
        onClick={() => setDismissed(true)}
        aria-label="Bildirimi kapat"
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}
