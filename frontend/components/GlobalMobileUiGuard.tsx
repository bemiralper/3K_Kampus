'use client';

import { useEffect } from 'react';
import { acquireScrollLock, releaseScrollLock } from '@/hooks/useModalScrollLock';

const DIALOG_SELECTOR = '[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]';
const MENU_SELECTOR = '[role="menu"]';
const GUARD_WATCH_SELECTOR = `${DIALOG_SELECTOR}, ${MENU_SELECTOR}, .ant-modal-wrap, .ant-drawer`;

function nodeMightAffectGuard(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  if (node.matches(GUARD_WATCH_SELECTOR)) return true;
  return node.firstElementChild !== null && Boolean(node.querySelector(GUARD_WATCH_SELECTOR));
}

function isRelevantMutation(mutation: MutationRecord, holdingLock: boolean): boolean {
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

  // Attribute mutation: ignore unrelated style/class ticks across the whole page
  const target = mutation.target;
  if (!(target instanceof Element)) return false;
  if (mutation.attributeName === 'aria-modal' || mutation.attributeName === 'open') return true;
  if (holdingLock) return target.matches(GUARD_WATCH_SELECTOR);
  return target.matches(GUARD_WATCH_SELECTOR);
}

function isElementVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  const wrap = el.closest<HTMLElement>('.ant-modal-wrap, .ant-drawer');
  if (wrap) {
    const wrapStyle = window.getComputedStyle(wrap);
    if (wrapStyle.display === 'none' || wrapStyle.visibility === 'hidden') return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function rescueClippedDialogs(dialogs: HTMLElement[]) {
  for (const dialog of dialogs) {
    const style = window.getComputedStyle(dialog);
    if (style.overflowY === 'hidden' && dialog.scrollHeight > dialog.clientHeight + 4) {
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
    || !isElementVisible(menu)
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
 * Uygulama genelinde açık modallarda arka plan kaymasını kilitler, taşan
 * dialog içeriklerini kurtarır ve [role="menu"] açılır menülerini görünür
 * ekran sınırları içine hizalar.
 */
export default function GlobalMobileUiGuard() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    let holdingLock = false;
    let rafId = 0;
    let pendingResize = false;

    const observer = new MutationObserver((mutations) => {
      for (let i = 0; i < mutations.length; i += 1) {
        if (isRelevantMutation(mutations[i], holdingLock)) {
          scheduleSync(false);
          return;
        }
      }
    });

    const syncUi = () => {
      rafId = 0;
      const forceRecompute = pendingResize;
      pendingResize = false;

      const visibleDialogs = Array.from(
        document.querySelectorAll<HTMLElement>(DIALOG_SELECTOR),
      ).filter(isElementVisible);

      if (visibleDialogs.length > 0 && !holdingLock) {
        acquireScrollLock();
        holdingLock = true;
      } else if (visibleDialogs.length === 0 && holdingLock) {
        releaseScrollLock();
        holdingLock = false;
      }

      if (visibleDialogs.length > 0) {
        rescueClippedDialogs(visibleDialogs);
      }

      const menus = document.querySelectorAll<HTMLElement>(MENU_SELECTOR);
      menus.forEach((menu) => clampSingleMenu(menu, forceRecompute));

      // Kendi yaptığımız inline stil güncellemelerinin observer'ı yeniden tetiklemesini önle
      observer.takeRecords();
    };

    const scheduleSync = (isResize: boolean) => {
      if (isResize) pendingResize = true;
      if (rafId) return;
      rafId = window.requestAnimationFrame(syncUi);
    };

    const onResize = () => scheduleSync(true);

    syncUi();

    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['style', 'class', 'aria-modal', 'aria-hidden', 'open'],
    });

    window.addEventListener('resize', onResize);
    window.addEventListener('orientationchange', onResize);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
      if (holdingLock) {
        releaseScrollLock();
        holdingLock = false;
      }
    };
  }, []);

  return null;
}
