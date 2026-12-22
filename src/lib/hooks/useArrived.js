'use client';

import { useEffect, useState } from 'react';

/**
 * The value of a promise the server streams to the page: null until it is in, and the last
 * value while a newer one loads (after a refresh). A failed promise gives an empty list.
 */
export function useArrived(promise) {
  const [value, setValue] = useState(null);
  useEffect(() => {
    if (!promise) return undefined;
    let active = true;
    Promise.resolve(promise).then(
      (result) => active && setValue(result),
      () => active && setValue([]),
    );
    return () => {
      active = false;
    };
  }, [promise]);
  return value;
}
