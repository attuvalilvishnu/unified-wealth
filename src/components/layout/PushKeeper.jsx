'use client';

import { useEffect } from 'react';
import { resaveExistingPush } from '@/lib/push/client';

const DONE_KEY = 'uw_push_resaved';

/** Once each time the app is opened, makes sure the server has this device's notification address. */
export function PushKeeper() {
  useEffect(() => {
    try {
      if (sessionStorage.getItem(DONE_KEY)) return;
      sessionStorage.setItem(DONE_KEY, '1');
    } catch {
      // Private mode: do it anyway.
    }
    resaveExistingPush().catch(() => {});
  }, []);
  return null;
}
