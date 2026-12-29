'use client';

import { useCallback, useEffect, useState } from 'react';

const KEY = 'ozel-ders-use-kisa-ad';

function readKisaAdPref(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function useDersDisplayPref() {
  const [useKisaAd, setUseKisaAdState] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setUseKisaAdState(readKisaAdPref());
    setHydrated(true);
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY) setUseKisaAdState(e.newValue === '1');
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const setUseKisaAd = useCallback((value: boolean) => {
    setUseKisaAdState(value);
    try {
      localStorage.setItem(KEY, value ? '1' : '0');
      window.dispatchEvent(new CustomEvent('ozel-ders-kisa-ad', { detail: value }));
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') setUseKisaAdState(detail);
    };
    window.addEventListener('ozel-ders-kisa-ad', onCustom);
    return () => window.removeEventListener('ozel-ders-kisa-ad', onCustom);
  }, []);

  return { useKisaAd, setUseKisaAd, hydrated };
}
