'use client';

import { useEffect } from 'react';

type SavedLockState = {
  bodyPaddingRight: string;
  containers: HTMLElement[];
};

const SCROLL_LOCK_CLASS = 'lms-scroll-locked';
const BODY_FIXED_CLASS = 'lms-body-fixed';
const CONTAINER_LOCK_CLASS = 'lms-container-scroll-locked';
const SCROLL_CONTAINERS_SELECTOR =
  '.app-main, .app-content, .coach-main, .coach-content, .muhasebe-main, .muhasebe-content';

let activeLockCount = 0;
let savedState: SavedLockState | null = null;

function clearInlineHiddenOverflow(el: HTMLElement | null | undefined) {
  if (!el) return;
  if (el.style.overflow === 'hidden') el.style.overflow = '';
  if (el.style.overflowY === 'hidden') el.style.overflowY = '';
}

function getScrollContainers(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>(SCROLL_CONTAINERS_SELECTOR));
}

export function getActiveScrollLockCount(): number {
  return activeLockCount;
}

/**
 * Clears leftover lock classes / inline `overflow: hidden` styles left behind
 * by third-party libraries (e.g. AntD) or interrupted transitions when no active
 * ref-counted lock remains.
 */
export function clearStaleInlineOverflowLocks() {
  if (typeof document === 'undefined' || activeLockCount > 0) return;

  const html = document.documentElement;
  const body = document.body;

  html.classList.remove(SCROLL_LOCK_CLASS);
  body.classList.remove(SCROLL_LOCK_CLASS, BODY_FIXED_CLASS);
  clearInlineHiddenOverflow(html);
  clearInlineHiddenOverflow(body);

  getScrollContainers().forEach((el) => {
    el.classList.remove(CONTAINER_LOCK_CLASS);
    clearInlineHiddenOverflow(el);
  });
}

export function acquireScrollLock() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (activeLockCount === 0) {
    const html = document.documentElement;
    const body = document.body;
    const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);
    const containers = getScrollContainers();

    savedState = {
      bodyPaddingRight: body.style.paddingRight,
      containers,
    };

    // Use pure overflow/overscroll locking on all devices (including touch phones/tablets).
    // Applying `position: fixed` to `<body>` on iOS/iPadOS Safari and Android WebView causes
    // viewport jumps, broken virtual-keyboard focus, and touch hit-testing lockups.
    containers.forEach((el) => el.classList.add(CONTAINER_LOCK_CLASS));
    html.classList.add(SCROLL_LOCK_CLASS);
    body.classList.add(SCROLL_LOCK_CLASS);

    if (scrollbarWidth > 0) {
      const computedPad = Number.parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${computedPad + scrollbarWidth}px`;
    }
  }

  activeLockCount += 1;
}

export function releaseScrollLock() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (activeLockCount <= 0) return;

  activeLockCount -= 1;
  if (activeLockCount > 0 || !savedState) return;

  const state = savedState;
  savedState = null;

  const html = document.documentElement;
  const body = document.body;

  html.classList.remove(SCROLL_LOCK_CLASS);
  body.classList.remove(SCROLL_LOCK_CLASS, BODY_FIXED_CLASS);
  body.style.paddingRight = state.bodyPaddingRight;

  clearInlineHiddenOverflow(body);
  clearInlineHiddenOverflow(html);

  const containersToClear = new Set<HTMLElement>([...state.containers, ...getScrollContainers()]);
  containersToClear.forEach((el) => {
    el.classList.remove(CONTAINER_LOCK_CLASS);
    clearInlineHiddenOverflow(el);
  });
}

/**
 * Prevents background page scrolling while one or more modals/drawers are open.
 * Uses ref-counted CSS classes without `body { position: fixed }` so mobile/tablet
 * browsers keep reliable touch hit-testing, virtual keyboards, and smooth recovery.
 */
export function useModalScrollLock(active = true) {
  useEffect(() => {
    if (!active) return;
    acquireScrollLock();
    return () => releaseScrollLock();
  }, [active]);
}
