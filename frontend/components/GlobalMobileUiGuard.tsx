'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import {
  acquireScrollLock,
  clearStaleInlineOverflowLocks,
  getActiveScrollLockCount,
  releaseScrollLock,
} from '@/hooks/useModalScrollLock';

const DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
const MENU_SELECTOR = '[role="menu"]';
const GUARD_WATCH_SELECTOR = `${DIALOG_SELECTOR}, ${MENU_SELECTOR}, .ant-modal-wrap, .ant-drawer`;

function nodeMightAffectGuard(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  if (node.matches(GUARD_WATCH_SELECTOR)) return true;
  return node.firstElementChild !== null && Boolean(node.querySelector(GUARD_WATCH_SELECTOR));
}

function isAntdManagedDialog(el: Element): boolean {
  return Boolean(el.closest('.ant-modal-root, .ant-drawer'));
}

function hasVisibleAntdOverlay(): boolean {
  const nodes = document.querySelectorAll<HTMLElement>('.ant-modal-wrap, .ant-drawer');
  for (let i = 0; i < nodes.length; i += 1) {
    const el = nodes[i];
    if (el.classList.contains('ant-drawer')) {
      if (el.classList.contains('ant-drawer-open')) return true;
      continue;
    }
    const cs = window.getComputedStyle(el);
    if (cs.display !== 'none' && cs.visibility !== 'hidden') return true;
  }
  return false;
}

function isAncestryVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  let cur: HTMLElement | null = el;
  while (cur && cur !== document.documentElement) {
    if (
      cur.hasAttribute('hidden')
      || cur.hasAttribute('inert')
      || cur.getAttribute('aria-hidden') === 'true'
    ) {
      return false;
    }
    const style = window.getComputedStyle(cur);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    cur = cur.parentElement;
  }
  if (window.getComputedStyle(el).pointerEvents === 'none') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isDialogVisibleForLock(el: HTMLElement): boolean {
  if (isAntdManagedDialog(el)) return false;
  return isAncestryVisible(el);
}

function hasScrollableDescendant(dialog: HTMLElement): boolean {
  const candidates = dialog.querySelectorAll<HTMLElement>('*');
  for (let i = 0; i < candidates.length; i += 1) {
    const child = candidates[i];
    if (child.scrollHeight <= child.clientHeight + 2) continue;
    const cs = window.getComputedStyle(child);
    if (cs.overflowY === 'auto' || cs.overflowY === 'scroll') return true;
  }
  return false;
}

function isRelevantMutation(
  mutation: MutationRecord,
  holdingLock: boolean,
  trackedDialogs: HTMLElement[],
): boolean {
  if (mutation.type === 'childList') {
    if (holdingLock && mutation.removedNodes.length > 0) return true;
    for (let i = 0; i < mutation.addedNodes.length; i += 1) {
      if (nodeMightAffectGuard(mutation.addedNodes[i])) return true;
    }
    if (!holdingLock) {
      for (let i = 0; i < mutation.removedNodes.length; i += 1) {
        if (nodeMightAffectGuard(mutation.removedNodes[i])) return true;
      }
    }
    return false;
  }

  const target = mutation.target;
  if (!(target instanceof Element)) return false;
  const attr = mutation.attributeName;
  if (attr === 'aria-modal' || attr === 'open') return true;

  if (holdingLock) {
    // Watch ancestor and self attribute toggles on currently visible dialogs (O(1) for 1-2 open modals).
    if (
      trackedDialogs.some(
        (d) => !d.isConnected || target === d || target.contains(d) || d.contains(target),
      )
    ) {
      return true;
    }
  }

  if (target.matches(GUARD_WATCH_SELECTOR)) return true;
  return attr === 'hidden' || attr === 'inert' || attr === 'aria-hidden';
}

function rescueClippedDialogs(dialogs: HTMLElement[]) {
  for (const dialog of dialogs) {
    if (dialog.dataset.uiOverflowRescued === '1') continue;
    const style = window.getComputedStyle(dialog);
    if (
      style.overflowY === 'hidden'
      && dialog.scrollHeight > dialog.clientHeight + 4
      && !hasScrollableDescendant(dialog)
    ) {
      dialog.style.overflowY = 'auto';
      dialog.style.overscrollBehavior = 'contain';
      dialog.dataset.uiOverflowRescued = '1';
    }
  }
}

function clampSingleMenu(menu: HTMLElement, forceRecompute: boolean) {
  if (
    menu.classList.contains('ant-dropdown-menu')
    || menu.closest('.ant-dropdown, .ant-select-dropdown')
    || !isAncestryVisible(menu)
  ) {
    return;
  }

  const vw = window.innerWidth;
  const margin = 8;

  if (menu.dataset.uiMenuClamped === '1') {
    if (!forceRecompute) {
      const currentRect = menu.getBoundingClientRect();
      if (currentRect.left >= margin && currentRect.right <= vw - margin) {
        return;
      }
    }
    menu.style.left = menu.dataset.uiOrigLeft ?? '';
    menu.style.right = menu.dataset.uiOrigRight ?? '';
    menu.style.maxWidth = menu.dataset.uiOrigMaxWidth ?? '';
    menu.style.translate = menu.dataset.uiOrigTranslate ?? '';
  } else {
    menu.dataset.uiOrigLeft = menu.style.left;
    menu.dataset.uiOrigRight = menu.style.right;
    menu.dataset.uiOrigMaxWidth = menu.style.maxWidth;
    menu.dataset.uiOrigTranslate = menu.style.translate;
  }

  let rect = menu.getBoundingClientRect();
  let changed = false;

  if (rect.width > vw - margin * 2) {
    menu.style.maxWidth = `${Math.max(160, vw - margin * 2)}px`;
    rect = menu.getBoundingClientRect();
    changed = true;
  }

  if (rect.left < margin || rect.right > vw - margin) {
    const computed = window.getComputedStyle(menu);
    if (computed.position === 'absolute') {
      if (rect.left < margin) {
        menu.style.left = '0px';
        menu.style.right = 'auto';
      } else {
        menu.style.right = '0px';
        menu.style.left = 'auto';
      }
      rect = menu.getBoundingClientRect();
      changed = true;
    }

    let dx = 0;
    if (rect.left < margin) {
      dx = margin - rect.left;
    } else if (rect.right > vw - margin) {
      dx = vw - margin - rect.right;
    }

    if (Math.abs(dx) > 0.5) {
      menu.style.translate = `${Math.round(dx)}px 0`;
      changed = true;
    }
  }

  if (changed) {
    menu.dataset.uiMenuClamped = '1';
  } else {
    delete menu.dataset.uiMenuClamped;
  }
}

/**
 * Uygulama genelinde açık özel modallarda arka plan kaymasını kilitler (AntD
 * kendi kilidini yönettiği için hariç tutulur), taşan dialog içeriklerini
 * kurtarır ve [role="menu"] açılır menülerini görünür ekran sınırları içine hizalar.
 */
export default function GlobalMobileUiGuard() {
  const pathname = usePathname();
  const triggerSyncRef = useRef<((forceCleanup?: boolean) => void) | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    let holdingLock = false;
    let trackedDialogs: HTMLElement[] = [];
    let rafId = 0;
    let pendingResize = false;
    let pendingCleanup = false;

    const observer = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i += 1) {
        if (isRelevantMutation(mutations[i], holdingLock, trackedDialogs)) {
          scheduleSync(false, false);
          return;
        }
      }
    });

    const syncUi = () => {
      rafId = 0;
      const forceRecompute = pendingResize;
      const shouldCleanupStale = pendingCleanup;
      pendingResize = false;
      pendingCleanup = false;

      const visibleDialogs = Array.from(
        document.querySelectorAll<HTMLElement>(DIALOG_SELECTOR),
      ).filter(isDialogVisibleForLock);

      trackedDialogs = visibleDialogs;

      if (visibleDialogs.length > 0 && !holdingLock) {
        acquireScrollLock();
        holdingLock = true;
      } else if (visibleDialogs.length === 0 && holdingLock) {
        releaseScrollLock();
        holdingLock = false;
      }

      if (visibleDialogs.length > 0) {
        rescueClippedDialogs(visibleDialogs);
      } else if (
        shouldCleanupStale
        && getActiveScrollLockCount() === 0
        && !hasVisibleAntdOverlay()
      ) {
        clearStaleInlineOverflowLocks();
      }

      const menus = document.querySelectorAll<HTMLElement>(MENU_SELECTOR);
      menus.forEach((menu) => clampSingleMenu(menu, forceRecompute));

      // Kendi yaptığımız inline stil güncellemelerinin observer'ı yeniden tetiklemesini önle
      observer.takeRecords();
    };

    const scheduleSync = (isResize: boolean, cleanupStale: boolean) => {
      if (isResize) pendingResize = true;
      if (cleanupStale) pendingCleanup = true;
      if (rafId) return;
      rafId = window.requestAnimationFrame(syncUi);
    };

    triggerSyncRef.current = (forceCleanup = false) => scheduleSync(false, forceCleanup);

    const onResize = () => scheduleSync(true, false);
    const onPageShow = () => scheduleSync(true, true);

    syncUi();

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'aria-modal', 'aria-hidden', 'hidden', 'inert', 'open'],
    });

    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);
    window.addEventListener('pageshow', onPageShow);

    return () => {
      triggerSyncRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      window.removeEventListener('pageshow', onPageShow);
      if (holdingLock) {
        releaseScrollLock();
        holdingLock = false;
      }
      trackedDialogs = [];
    };
  }, []);

  useEffect(() => {
    triggerSyncRef.current?.(true);
    const timer = window.setTimeout(() => triggerSyncRef.current?.(true), 180);
    return () => window.clearTimeout(timer);
  }, [pathname]);

  return null;
}
