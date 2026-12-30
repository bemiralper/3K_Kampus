"use client";

import { useEffect, useRef } from "react";
import { acquireScrollLock, releaseScrollLock } from "@/hooks/useModalScrollLock";

/**
 * Tam ekran / yan panel çekmeceler için referans sayaçlı gövde kaydırma kilidi,
 * Escape ile kapatma ve odak geri yükleme.
 */
export function useSheetChrome(open: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    acquireScrollLock();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseScrollLock();
      prevFocus?.focus?.();
    };
  }, [open]);
}

export default useSheetChrome;
