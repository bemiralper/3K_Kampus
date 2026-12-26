'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import SinavCalendarAdmin from '@/components/website-admin/SinavCalendarAdmin';
import {
  invalidateLandingCache,
  websiteAdminApi,
  type SinavTakvim,
} from '@/lib/website-api';
import s from '@/components/olcme/deneme/denemeTakvim.module.css';

type ToastState = {
  text: string;
  type: 'success' | 'error';
  undoLabel?: string;
  onUndo?: () => void | Promise<void>;
} | null;

export default function DenemeTakvimiPage() {
  const [sinavlar, setSinavlar] = useState<SinavTakvim[]>([]);
  const [canWrite, setCanWrite] = useState(true);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<ToastState>(null);
  const timerRef = useRef<number | null>(null);
  const didFetchRef = useRef(false);

  const clearToastTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const flash = useCallback(
    (
      msg: string,
      type: 'success' | 'error' = 'success',
      options?: { undoLabel?: string; onUndo?: () => void | Promise<void> },
    ) => {
      clearToastTimer();
      setToast({
        text: msg,
        type,
        undoLabel: options?.undoLabel,
        onUndo: options?.onUndo,
      });
      timerRef.current = window.setTimeout(() => {
        setToast(null);
        timerRef.current = null;
      }, options?.onUndo ? 7000 : 4000);
    },
    [clearToastTimer],
  );

  useEffect(() => () => clearToastTimer(), [clearToastTimer]);

  const reload = useCallback(
    async (opts?: { invalidate?: boolean }) => {
      const res = await websiteAdminApi.list<SinavTakvim>('sinav-takvim');
      if (res.success && res.data) {
        setSinavlar([...res.data].sort((a, b) => a.tarih.localeCompare(b.tarih)));
        if (typeof res.can_write === 'boolean') {
          setCanWrite(res.can_write);
        }
      } else {
        flash(res.error || 'Sınav takvimi yüklenemedi', 'error');
      }
      if (opts?.invalidate) {
        await invalidateLandingCache();
      }
    },
    [flash],
  );

  useEffect(() => {
    if (didFetchRef.current) return;
    didFetchRef.current = true;
    void reload({ invalidate: false }).finally(() => setLoading(false));
  }, [reload]);

  return (
    <div className="section">
      {toast && (
        <div
          className={`${s.toast} ${toast.type === 'success' ? s.toastOk : s.toastBad}`}
          role={toast.type === 'error' ? 'alert' : 'status'}
        >
          <span className={s.toastText}>{toast.text}</span>
          {toast.onUndo && (
            <button
              type="button"
              className={s.toastUndo}
              onClick={() => {
                const fn = toast.onUndo;
                clearToastTimer();
                setToast(null);
                if (fn) void fn();
              }}
            >
              {toast.undoLabel || 'Geri al'}
            </button>
          )}
        </div>
      )}

      {loading ? (
        <p className={s.empty}>Yükleniyor…</p>
      ) : (
        <SinavCalendarAdmin
          sinavlar={sinavlar}
          canWrite={canWrite}
          onReload={() => reload({ invalidate: true })}
          onMessage={flash}
        />
      )}
    </div>
  );
}
