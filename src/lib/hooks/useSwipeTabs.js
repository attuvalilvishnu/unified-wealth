'use client';

import { useEffect } from 'react';

const MIN_DISTANCE = 60;
const MAX_TIME = 700;
// Swipes that start on these move them instead of the tabs.
const OWN_SWIPE = 'input, textarea, select, [contenteditable="true"], [role="slider"], [role="tablist"], svg, canvas, table, [data-no-swipe]';

/** Whether something between the target and the page scrolls sideways, as a wide table does. */
function scrollsSideways(target) {
  for (let el = target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const { overflowX } = getComputedStyle(el);
      if (overflowX === 'auto' || overflowX === 'scroll') return true;
    }
  }
  return false;
}

// The tab bars on the page that a swipe can move; the one with the highest priority does.
const bars = new Set();

/** Whether a bar with a higher priority is on the page, in the same window. */
function outranked(own) {
  const scope = own.ref.current?.closest('[role="dialog"]') || null;
  return [...bars].some(
    (bar) =>
      bar !== own &&
      bar.priority > own.priority &&
      bar.ref.current?.isConnected &&
      (bar.ref.current.closest('[role="dialog"]') || null) === scope
  );
}

/**
 * On a touch screen, a swipe across the page moves to the next tab of `tablistRef` (to the left)
 * or the one before (to the right), as tapping it would. With several bars on the page, the one
 * with the highest `priority` moves, such as the brokerages above a page's own tabs.
 */
export function useSwipeTabs(tablistRef, priority = 1) {
  useEffect(() => {
    const own = { ref: tablistRef, priority };
    bars.add(own);
    let start = null;
    const onStart = (event) => {
      const tablist = tablistRef.current;
      const target = event.target;
      start = null;
      if (!tablist || event.touches.length !== 1 || !(target instanceof Element)) return;
      // Within the window the tabs are in; a window over the page keeps its swipes.
      const dialog = tablist.closest('[role="dialog"]');
      if (dialog ? !dialog.contains(target) : target.closest('[role="dialog"]')) return;
      if (target.closest(OWN_SWIPE) || scrollsSideways(target)) return;
      const { clientX, clientY } = event.touches[0];
      start = { x: clientX, y: clientY, time: Date.now() };
    };
    const onEnd = (event) => {
      const tablist = tablistRef.current;
      if (!start || !tablist) return;
      const { clientX, clientY } = event.changedTouches[0];
      const dx = clientX - start.x;
      const dy = clientY - start.y;
      const quick = Date.now() - start.time <= MAX_TIME;
      start = null;
      if (!quick || Math.abs(dx) < MIN_DISTANCE || Math.abs(dx) < Math.abs(dy) * 2) return;
      if (outranked(own)) return;
      const tabs = [...tablist.querySelectorAll('[role="tab"]')].filter((tab) => !tab.disabled);
      const now = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
      const next = tabs[now + (dx < 0 ? 1 : -1)];
      if (now < 0 || !next) return;
      next.click();
      next.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    };
    document.addEventListener('touchstart', onStart, { passive: true });
    document.addEventListener('touchend', onEnd, { passive: true });
    return () => {
      bars.delete(own);
      document.removeEventListener('touchstart', onStart);
      document.removeEventListener('touchend', onEnd);
    };
  }, [tablistRef, priority]);
}
