'use client';

import { useEffect, useState } from 'react';
import { BellRing, X } from 'lucide-react';
import {
  detectPushEnvironment,
  getCurrentDevicePushSubscription,
  subscribeCurrentDeviceToPush,
} from '@/lib/student-push';

const DISMISS_KEY = 'sp-push-optin-banner-dismissed';

export default function PushPermissionBanner() {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const check = async () => {
      try {
        if (window.localStorage.getItem(DISMISS_KEY) === '1') return;
      } catch {
        /* ignore storage error */
      }
      const env = detectPushEnvironment();
      if (!env.supported || env.permission !== 'default') return;
      const existing = await getCurrentDevicePushSubscription();
      if (active && !existing) {
        setVisible(true);
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, []);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  const handleEnable = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await subscribeCurrentDeviceToPush();
      setVisible(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Bildirim açılamadı.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="sp-push-banner" role="region" aria-label="Anlık bildirim önerisi">
      <div className="sp-push-banner-left">
        <span className="sp-push-banner-ic">
          <BellRing size={16} />
        </span>
        <div style={{ minWidth: 0 }}>
          <strong>Anlık bildirimleri aç</strong>
          <span>
            {errorMsg || 'Koç mesajları, ödevler ve deneme sonuçları cihazına anında gelsin.'}
          </span>
        </div>
      </div>

      <div className="sp-push-banner-actions">
        <button
          type="button"
          className="sp-btn sp-btn-primary sp-btn-sm"
          disabled={busy}
          onClick={handleEnable}
        >
          {busy ? 'Açılıyor…' : 'Bildirimleri Aç'}
        </button>
        <button
          type="button"
          className="sp-icon-btn"
          onClick={dismiss}
          aria-label="Bildirim önerisini kapat"
          title="Şimdilik kapat"
          style={{ width: 30, height: 30 }}
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
