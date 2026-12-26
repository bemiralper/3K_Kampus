"use client";

import { useEffect, useLayoutEffect, useState } from "react";

export const HUB_ACTIONS_SLOT_ID = "tpl-hub-actions";

const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * Şablonlar Merkezi'nin tek satırlık üst araç çubuğundaki sağ aksiyon alanını döner.
 * Slot DOM'da yoksa `null` döner (ör. Muhasebe gibi bağımsız gömülmemiş sayfalarda normal render yapılır).
 */
export function useHubActionsSlot(): HTMLElement | null {
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  useIsomorphicLayoutEffect(() => {
    setSlot(document.getElementById(HUB_ACTIONS_SLOT_ID));
  }, []);

  return slot;
}
