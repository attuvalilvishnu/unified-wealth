'use client';

import { useEffect, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import styles from './NavProgress.module.css';

/** The link a click would follow inside the app, or null. */
function appLinkOf(event) {
  if (event.defaultPrevented || event.button !== 0) return null;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
  if (!link || link.target === '_blank' || link.hasAttribute('download')) return null;
  // A row being picked to compare (a tick box for now): its click stays on the page.
  if (link.getAttribute('role') === 'checkbox') return null;
  // A link the page handles itself, staying put (a Watchlist row shown in the quick view beside it)
  if (link.hasAttribute('data-stays')) return null;
  const url = new URL(link.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  // Only the part after # changes: the page stays.
  if (url.pathname === window.location.pathname && url.search === window.location.search) {
    return null;
  }
  return url;
}

/**
 * A bar across the top of the screen from the moment a link is clicked until the new page is
 * shown, so a click never looks like it did nothing.
 */
export function NavProgress() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() || '';
  const [state, setState] = useState({ phase: 'idle', at: `${pathname}?${search}` });
  const here = `${pathname}?${search}`;

  // The new page is shown: finish the bar (adjusted while rendering, no effect needed).
  if (state.at !== here) {
    setState({ phase: state.phase === 'loading' ? 'done' : 'idle', at: here });
  }

  useEffect(() => {
    const onClick = (event) => {
      if (appLinkOf(event)) setState((prev) => ({ ...prev, phase: 'loading' }));
    };
    // Before the link's own handler, which keeps the browser from following it.
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, []);

  useEffect(() => {
    if (state.phase === 'idle') return undefined;
    // 'done' fades out; 'loading' gives up after a while (a link that did not navigate).
    const timer = setTimeout(
      () => setState((prev) => ({ ...prev, phase: 'idle' })),
      state.phase === 'done' ? 350 : 10000,
    );
    return () => clearTimeout(timer);
  }, [state.phase]);

  if (state.phase === 'idle') return null;
  return (
    <div
      className={`${styles.bar} ${state.phase === 'done' ? styles.done : styles.loading}`}
      role="progressbar"
      aria-label="Opening page"
    />
  );
}
