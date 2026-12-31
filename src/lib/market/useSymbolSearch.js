'use client';

import { useEffect, useState } from 'react';

/**
 * The app's one stock and fund search, used by every box that looks a symbol up: part of a
 * symbol or a company name, asked of /api/instruments/search a moment after typing stops.
 * `results` is what it found ([{ symbol, name, exchange, type }], empty when nothing matches),
 * or null when the search could not be reached. `searched` is true once it answered for the
 * text typed now.
 */
export function useSymbolSearch(query, enabled = true) {
  const typed = String(query || '').trim();
  const [found, setFound] = useState({ q: '', results: [] });

  useEffect(() => {
    if (!enabled || !typed || typeof fetch !== 'function') return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      fetch(`/api/instruments/search?q=${encodeURIComponent(typed)}`)
        .then((res) => (res.ok ? res.json() : { results: null }))
        .catch(() => ({ results: null }))
        .then((data) => {
          if (!cancelled) {
            setFound({ q: typed, results: Array.isArray(data?.results) ? data.results : null });
          }
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, typed]);

  const searched = typed !== '' && found.q === typed;
  return {
    typed,
    searched,
    searching: enabled && typed !== '' && !searched,
    results: searched ? found.results : [],
  };
}
