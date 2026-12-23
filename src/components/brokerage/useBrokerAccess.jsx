'use client';

import { useEffect, useState } from 'react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { BROKERAGE_CHOICES, brokerageNameOf, idsByStatus } from '@/lib/admin/brokerageChoices';
import { BrokeragePickModal } from './BrokeragePickModal';

/** How often to look for the admin's answer while a request waits. */
const CHECK_EVERY = 30_000;

const NOTES = { requested: 'Asked for, waiting', approved: 'Approved' };

/**
 * The member's broker access, brokerage by brokerage, and what they can do with it: ask for
 * brokerages, take waiting requests back (some or all), and connect one that is approved. Shared
 * by the Dashboard's Get started card and the profile menu; render `modals` once.
 */
export function useBrokerAccess({ defaultAccess = 'none' } = {}) {
  const { user } = usePreferences();
  const [state, setState] = useState(() => ({
    access: user?.brokerAccess || defaultAccess,
    requests: user?.brokerRequests || {},
    // null: any brokerage may be linked
    // Without a status from the server, as before: allowed means any brokerage.
    connectable:
      user?.connectable !== undefined
        ? user.connectable
        : !user?.brokerAccess || user.brokerAccess === 'allowed'
          ? null
          : [],
  }));
  const [open, setOpen] = useState(null); // 'ask' | 'withdraw' | 'connect'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { requested, approved, declined } = idsByStatus(state.requests);
  const anyBrokerage = state.connectable === null;
  // Brokerages still to ask for: not waiting, not approved.
  const canAskMore = !anyBrokerage && BROKERAGE_CHOICES.some(([id]) => !requested.includes(id) && !approved.includes(id));

  const waiting = requested.length > 0;
  // While a request waits, look for the admin's answer now and then, and when the app comes back
  // into view, so it shows without a reload.
  useEffect(() => {
    if (!waiting) return undefined;
    let stopped = false;
    const check = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const res = await fetch('/api/broker-access');
        if (!res.ok) return;
        const data = await res.json();
        if (stopped || !data?.requests) return;
        setState((before) => ({
          access: data.access || before.access,
          requests: data.requests,
          connectable: data.connectable === undefined ? before.connectable : data.connectable,
        }));
      } catch {
        // Try again next time.
      }
    };
    const timer = setInterval(check, CHECK_EVERY);
    document.addEventListener('visibilitychange', check);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [waiting]);

  const send = async (method, brokerages) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/broker-access', {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(brokerages ? { brokerages } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save that.');
      setState((before) => ({
        access: data.access || before.access,
        requests: data.requests || before.requests,
        connectable: data.connectable === undefined ? before.connectable : data.connectable,
      }));
      setOpen(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const openConnect = async (brokerage) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/snaptrade/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(brokerage ? { brokerage } : {}),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.redirectURI) throw new Error(data.error || 'Could not open the connection.');
      window.location.assign(data.redirectURI);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  const actions = {
    ask: () => {
      setError('');
      setOpen('ask');
    },
    // One waiting: taken back right away. Several: pick which.
    withdraw: () => {
      setError('');
      if (requested.length === 1) send('DELETE', requested);
      else setOpen('withdraw');
    },
    // Any brokerage, or the one approved: straight to it. Several approved: pick which.
    connect: () => {
      setError('');
      if (anyBrokerage) openConnect(null);
      else if (approved.length === 1) openConnect(approved[0]);
      else if (approved.length > 1) setOpen('connect');
    },
  };

  const close = () => {
    setOpen(null);
    setError('');
  };
  const modals =
    open === 'ask' ? (
      <BrokeragePickModal
        title="Ask for broker access"
        intro="Which brokerages do you want to link? Pick one or more. The admin approves each one."
        choices={BROKERAGE_CHOICES.map(([id, name]) => {
          const status = state.requests[id];
          return { id, name, note: NOTES[status], disabled: status === 'requested' || status === 'approved' };
        })}
        confirmLabel={(n, sending) => (sending ? 'Asking…' : n > 1 ? `Ask for ${n}` : 'Ask')}
        busy={busy}
        error={error}
        onConfirm={(ids) => send('POST', ids)}
        onClose={close}
      />
    ) : open === 'withdraw' ? (
      <BrokeragePickModal
        title="Withdraw requests"
        intro="Which requests do you want to take back? The rest keep waiting for the admin."
        choices={requested.map((id) => ({ id, name: brokerageNameOf(id) }))}
        initial={requested}
        confirmLabel={(n, sending) =>
          sending ? 'Withdrawing…' : n === requested.length ? 'Withdraw all' : `Withdraw ${n}`
        }
        busy={busy}
        error={error}
        onConfirm={(ids) => send('DELETE', ids)}
        onClose={close}
      />
    ) : open === 'connect' ? (
      <BrokeragePickModal
        title="Connect a brokerage"
        intro="Which approved brokerage do you want to link now?"
        multiple={false}
        choices={approved.map((id) => ({ id, name: brokerageNameOf(id) }))}
        confirmLabel={(n, sending) => (sending ? 'Opening…' : 'Connect')}
        busy={busy}
        error={error}
        onConfirm={([id]) => openConnect(id)}
        onClose={close}
      />
    ) : null;

  return {
    access: state.access,
    requested,
    approved,
    declined,
    anyBrokerage,
    canAskMore,
    busy,
    // Shown where the action was started, when no window is open
    error: open ? '' : error,
    ...actions,
    modals,
  };
}
