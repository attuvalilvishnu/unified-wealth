'use client';

import { useEffect } from 'react';

// How many open pop-ups hold the page still, and how the page was before the first of them: one
// opened over another (Compare over the quick view) leaves the page still until the last closes
let holders = 0;
let before = null;

/**
 * While `active`, the page under a pop-up stops scrolling; only the pop-up scrolls. Its scrollbar
 * strip stays, so nothing under the pop-up moves sideways.
 */
export function usePageScrollLock(active) {
  useEffect(() => {
    if (!active) return undefined;
    const page = document.documentElement.style;
    if (holders === 0) {
      before = { overflow: page.overflow, scrollbarGutter: page.scrollbarGutter };
      page.overflow = 'hidden';
      page.scrollbarGutter = 'stable';
    }
    holders += 1;
    return () => {
      holders -= 1;
      if (holders === 0 && before) {
        page.overflow = before.overflow;
        page.scrollbarGutter = before.scrollbarGutter;
        before = null;
      }
    };
  }, [active]);
}
