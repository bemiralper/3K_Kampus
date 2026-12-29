'use client';

import { useEffect } from 'react';

type SavedElementStyles = {
  el: HTMLElement;
  overflow: string;
  overscrollBehavior: string;
};

type SavedLockState = {
  scrollY: number;
  htmlOverflow: string;
  htmlOverscrollBehavior: string;
  bodyOverflow: string;
  bodyOverscrollBehavior: string;
  bodyPosition: string;
  bodyTop: string;
  bodyLeft: string;
  bodyRight: string;
  bodyWidth: string;
  bodyPaddingRight: string;
  appliedBodyFixed: boolean;
  containers: SavedElementStyles[];
};

let activeLockCount = 0;
let savedState: SavedLockState | null = null;

export function acquireScrollLock() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  if (activeLockCount === 0) {
    const html = document.documentElement;
    const body = document.body;
    const scrollY = window.scrollY || html.scrollTop || 0;
    const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);

    const containers: SavedElementStyles[] = [];
    document
      .querySelectorAll<HTMLElement>(
        '.app-main, .app-content, .coach-main, .coach-content, .muhasebe-main, .muhasebe-content',
      )
      .forEach((el) => {
        containers.push({
          el,
          overflow: el.style.overflow,
          overscrollBehavior: el.style.overscrollBehavior,
        });
        el.style.overflow = 'hidden';
        el.style.overscrollBehavior = 'none';
      });

    const appliedBodyFixed = body.style.position !== 'fixed';

    savedState = {
      scrollY,
      htmlOverflow: html.style.overflow,
      htmlOverscrollBehavior: html.style.overscrollBehavior,
      bodyOverflow: body.style.overflow,
      bodyOverscrollBehavior: body.style.overscrollBehavior,
      bodyPosition: body.style.position,
      bodyTop: body.style.top,
      bodyLeft: body.style.left,
      bodyRight: body.style.right,
      bodyWidth: body.style.width,
      bodyPaddingRight: body.style.paddingRight,
      appliedBodyFixed,
      containers,
    };

    html.style.overflow = 'hidden';
    html.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';

    if (appliedBodyFixed) {
      if (scrollbarWidth > 0) {
        const computedPad = Number.parseFloat(window.getComputedStyle(body).paddingRight) || 0;
        body.style.paddingRight = `${computedPad + scrollbarWidth}px`;
      }
      body.style.position = 'fixed';
      body.style.top = `-${scrollY}px`;
      body.style.left = '0';
      body.style.right = '0';
      body.style.width = '100%';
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

  html.style.overflow = state.htmlOverflow;
  html.style.overscrollBehavior = state.htmlOverscrollBehavior;
  body.style.overflow = state.bodyOverflow;
  body.style.overscrollBehavior = state.bodyOverscrollBehavior;

  if (state.appliedBodyFixed) {
    body.style.position = state.bodyPosition;
    body.style.top = state.bodyTop;
    body.style.left = state.bodyLeft;
    body.style.right = state.bodyRight;
    body.style.width = state.bodyWidth;
    body.style.paddingRight = state.bodyPaddingRight;
  }

  state.containers.forEach(({ el, overflow, overscrollBehavior }) => {
    el.style.overflow = overflow;
    el.style.overscrollBehavior = overscrollBehavior;
  });

  if (state.appliedBodyFixed) {
    try {
      window.scrollTo({ top: state.scrollY, behavior: 'instant' as ScrollBehavior });
    } catch {
      window.scrollTo(0, state.scrollY);
    }
  }
}

/**
 * Prevents background page scrolling (including iOS Safari touch-scroll chaining)
 * while one or more modals are open. Ref-counted so nested modals restore cleanly.
 */
export function useModalScrollLock(active = true) {
  useEffect(() => {
    if (!active) return;
    acquireScrollLock();
    return () => releaseScrollLock();
  }, [active]);
}
