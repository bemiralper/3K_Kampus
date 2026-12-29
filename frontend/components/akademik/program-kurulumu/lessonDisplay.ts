'use client';

import { useCallback, useEffect, useState } from 'react';
import type { ClassLessonPlan } from '@/lib/academic-api';

const STORAGE_KEY = 'pk_hide_lesson_numbers';
const SYNC_EVENT = 'pk:hide-lesson-numbers-changed';

const TRAILING_NUM_RE = /^(.{2,}?)\s*[-–—]?\s*(\d{1,2})$/;

export function stripTrailingLessonNumber(raw: string): {
  base: string;
  suffix: string | null;
} {
  const trimmed = (raw || '').trim();
  const m = trimmed.match(TRAILING_NUM_RE);
  if (!m) return { base: trimmed, suffix: null };
  const base = m[1].trim();
  if (base.length < 2) return { base: trimmed, suffix: null };
  return { base, suffix: m[2] };
}

export type LessonDisplayInfo = {
  /** Ekranda ana başlık olarak gösterilecek ad */
  label: string;
  /** Ad gizlendiyse/kısaltıldıysa gösterilecek asıl ders adı (ör. "Biyoloji-1") */
  originalLabel: string | null;
  /** Sondan gizlenen numara eki (ör. "1", "2") */
  suffix: string | null;
  /** Görünüm asıl addan farklı mı? */
  isHidden: boolean;
};

export function resolveLessonDisplay(
  rawDisplay: string,
  originalName: string | null | undefined,
  hideNumbers: boolean,
): LessonDisplayInfo {
  const primary = (rawDisplay || originalName || 'Ders').trim();
  const canonical = (originalName || primary).trim();

  // Plan üzerinde özel gorunen_ad tanımlıysa ve asıl addan farklıysa her zaman asıl adı belirt
  if (canonical && primary.toLocaleLowerCase('tr-TR') !== canonical.toLocaleLowerCase('tr-TR')) {
    return {
      label: primary,
      originalLabel: canonical,
      suffix: stripTrailingLessonNumber(canonical).suffix,
      isHidden: true,
    };
  }

  if (hideNumbers) {
    const { base, suffix } = stripTrailingLessonNumber(primary);
    if (suffix && base !== primary) {
      return {
        label: base,
        originalLabel: canonical,
        suffix,
        isHidden: true,
      };
    }
  }

  return {
    label: primary,
    originalLabel: null,
    suffix: null,
    isHidden: false,
  };
}

export function resolvePlanLessonDisplay(
  plan: Pick<ClassLessonPlan, 'ders_gorunen_ad' | 'ders_ad' | 'gorunen_ad'>,
  hideNumbers: boolean,
): LessonDisplayInfo {
  return resolveLessonDisplay(
    plan.gorunen_ad?.trim() || plan.ders_gorunen_ad || plan.ders_ad,
    plan.ders_ad,
    hideNumbers,
  );
}

/** Adım 2 ve Adım 3 arasında senkron çalışan "1/2 sayılarını gizle" tercihi. */
export function useHideLessonNumbers(): [boolean, (next: boolean) => void] {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    try {
      setHidden(window.localStorage.getItem(STORAGE_KEY) === '1');
    } catch {
      /* ignore */
    }
    const onSync = (e: Event) => {
      const val = (e as CustomEvent<boolean>).detail;
      if (typeof val === 'boolean') setHidden(val);
    };
    window.addEventListener(SYNC_EVENT, onSync);
    return () => window.removeEventListener(SYNC_EVENT, onSync);
  }, []);

  const update = useCallback((next: boolean) => {
    setHidden(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new CustomEvent<boolean>(SYNC_EVENT, { detail: next }));
  }, []);

  return [hidden, update];
}
