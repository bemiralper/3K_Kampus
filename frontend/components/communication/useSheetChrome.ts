"use client";

import { useEffect, useRef } from "react";

let openSheetCount = 0;
let savedBodyOverflow = "";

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
    const { body } = document;
    if (openSheetCount === 0) {
      savedBodyOverflow = body.style.overflow;
      body.style.overflow = "hidden";
    }
    openSheetCount += 1;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        onCloseRef.current();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      openSheetCount = Math.max(0, openSheetCount - 1);
      if (openSheetCount === 0) {
        body.style.overflow = savedBodyOverflow;
      }
      prevFocus?.focus?.();
    };
  }, [open]);
}

export default useSheetChrome;
