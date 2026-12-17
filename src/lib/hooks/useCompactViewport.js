'use client';

import { useEffect, useState } from 'react';

/**
 * Returns true when the viewport width is at or below `maxWidth` px.
 * Starts as `false` during SSR/hydration to prevent hydration mismatches.
 */
export function useCompactViewport(maxWidth = 640) {
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia(`(max-width: ${maxWidth}px)`);
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, [maxWidth]);

  return compact;
}
