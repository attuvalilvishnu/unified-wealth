'use client';

import { useEffect, useState } from 'react';

// Loaded once per page visit for each set of symbols
const loaded = new Map();
// One empty answer, so a page waiting for profiles doesn't recompute on every render
const EMPTY = {};

/**
 * Each holding's sector mix, top holdings and yield from live sources (see fundProfiles), by
 * symbol: {} until loaded or when they can't be reached.
 */
export function useFundProfiles(symbols = []) {
  const key = [...new Set(symbols.map((s) => String(s || '').trim().toUpperCase()).filter(Boolean))].sort().join(',');
  // The last answer, with the symbols it was for
  const [fetched, setFetched] = useState({ key: '', profiles: {} });

  useEffect(() => {
    if (!key || loaded.has(key)) return undefined;
    let active = true;
    fetch(`/api/instruments/profiles?symbols=${encodeURIComponent(key)}`)
      .then((res) => (res.ok ? res.json() : null))
      .catch(() => null)
      .then((body) => {
        const next = body?.profiles || {};
        if (body) loaded.set(key, next);
        if (active) setFetched({ key, profiles: next });
      });
    return () => {
      active = false;
    };
  }, [key]);

  if (!key) return EMPTY;
  return loaded.get(key) || (fetched.key === key ? fetched.profiles : EMPTY);
}
