'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * The member's spouse link (filing together), from /api/tax/spouse, with what can be done with
 * it. `available` is false where linking is not set up (sample data, or before migration 0021).
 */
export function useSpouseLink() {
  const [state, setState] = useState({ loading: true, available: false, link: null, spouse: null });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/tax/spouse', { cache: 'no-store' });
      const json = res.ok ? await res.json() : {};
      setState({ loading: false, available: Boolean(json.available), link: json.link || null, spouse: json.spouse || null });
    } catch {
      setState({ loading: false, available: false, link: null, spouse: null });
    }
  }, []);

  useEffect(() => {
    // The first read is a fetch, so its setState lands after this effect has run.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const send = useCallback(async (method, body) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/tax/spouse', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(json.error || 'Something went wrong. Try again.');
        return false;
      }
      setState({ loading: false, available: true, link: json.link || null, spouse: json.spouse || null });
      return true;
    } catch {
      setError('Could not reach the server. Try again.');
      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    ...state,
    busy,
    error,
    reload: load,
    ask: (spouseId) => send('POST', { spouseId }),
    accept: () => send('PATCH', { action: 'accept' }),
    end: () => send('DELETE'),
  };
}
