'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const CURRENT = 'uw_current_page';
const PREVIOUS = 'uw_previous_page';

/** Remembers the page before this one, for pages that close back to it. Call it once, in the shell. */
export function useRememberPreviousPage() {
  const pathname = usePathname();
  useEffect(() => {
    try {
      const page = `${window.location.pathname}${window.location.search}`;
      const last = window.sessionStorage.getItem(CURRENT);
      if (last && last !== page) window.sessionStorage.setItem(PREVIOUS, last);
      window.sessionStorage.setItem(CURRENT, page);
    } catch {
      // Storage can be unavailable; closing then goes to the dashboard.
    }
  }, [pathname]);
}

/** The page to go back to, never the page itself; the dashboard when there is none. */
export function previousPage(current) {
  try {
    const page = window.sessionStorage.getItem(PREVIOUS);
    if (page && !page.startsWith(current)) return page;
  } catch {
    // Fall through
  }
  return '/dashboard';
}
