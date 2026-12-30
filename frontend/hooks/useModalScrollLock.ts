'use client';

import { useEffect } from 'react';

type SavedLockState = {
  scrollY: number;
  bodyTop: string;
  bodyPaddingRight: string;
  appliedBodyFixed: boolean;
  containers: HTMLElement[];
};

const SCROLL_LOCK_CLASS = 'lms-scroll-locked';
const BODY_FIXED_CLASS = 'lms-body-fixed';
const CONTAINER_LOCK_CLASS = 'lms-container-scroll-locked';

let activeLockCount = 0;
let savedState: SavedLockState | null = null;

function needsFixedBodyLock(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  } catch {
    return false;
  }
}

export function acquireScrollLock() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (activeLockCount === 0) {
    const html = document.documentElement;
    const body = document.body;
    const scrollY = window.scrollY || html.scrollTop || 0;
    const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);

    const containers = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.app-main, .app-content, .coach-main, .coach-content, .muhasebe-main, .muhasebe-content',
      ),
    );

    // Only apply position: fixed on touch devices (iOS/Android rubber-band prevention).
    // On desktop, overflow: hidden prevents scroll without tearing down compositor layers.
    const appliedBodyFixed = needsFixedBodyLock() && body.style.position !== 'fixed';

    savedState = {
      scrollY,
      bodyTop: body.style.top,
      bodyPaddingRight: body.style.paddingRight,
      appliedBodyFixed,
      containers,
    };

    containers.forEach((el) => el.classList.add(CONTAINER_LOCK_CLASS));
    html.classList.add(SCROLL_LOCK_CLASS);
    body.classList.add(SCROLL_LOCK_CLASS);

    if (scrollbarWidth > 0 && !appliedBodyFixed) {
      const computedPad = Number.parseFloat(window.getComputedStyle(body).paddingRight) || 0;
      body.style.paddingRight = `${computedPad + scrollbarWidth}px`;
    }

    if (appliedBodyFixed) {
      body.classList.add(BODY_FIXED_CLASS);
      body.style.top = `-${scrollY}px`;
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

  // Clear any stale inline overflow left behind by legacy components that raced with the guard.
  if (body.style.overflow === 'hidden') body.style.overflow = '';
  if (html.style.overflow === 'hidden') html.style.overflow = '';

  state.containers.forEach((el) => el.classList.remove(CONTAINER_LOCK_CLASS));

  if (state.appliedBodyFixed) {
    body.style.top = state.bodyTop;
    try {
      window.scrollTo({ top: state.scrollY, behavior: 'instant' as ScrollBehavior });
    } catch {
      window.scrollTo(0, state.scrollY);
    }
  }
}

/**
 * Prevents background page scrolling (including iOS Safari touch-scroll chaining)
 * while one or more modals are open. Uses CSS classes instead of overwriting inline
 * overflow styles so legacy manual overflow locks cannot strand the page in overflow: hidden.
 */
export function useModalScrollLock(active = true) {
  useEffect(() => {
    if (!active) return;
    acquireScrollLock();
    return () => releaseScrollLock();
  }, [active]);
}
