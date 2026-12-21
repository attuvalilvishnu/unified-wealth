'use client';

import { useState } from 'react';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { DELETION_REQUEST_EVENT } from '@/lib/account/deleteAccount';
import { formatShortDate } from '@/utils/format';
import styles from './DeleteAccountCard.module.css';

/** The member asks for their account to be deleted; the admin deletes it. They can withdraw it. */
export function DeleteAccountCard() {
  const { deletionRequestedAt: requestedAt, setDeletionRequestedAt: setRequestedAt } =
    usePreferences();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const send = async (method) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/account/deletion-request', { method });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not save your request.');
      setRequestedAt(body.requestedAt || null);
      window.dispatchEvent(new Event(DELETION_REQUEST_EVENT));
      setConfirming(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Delete account">
      {requestedAt ? (
        <>
          <p className={styles.text} role="status">
            You asked for your account to be deleted on {formatShortDate(requestedAt)}. It will be
            deleted within a few days, with your linked brokerages and everything imported.
          </p>
          <Button variant="secondary" disabled={busy} onClick={() => send('DELETE')}>
            {busy ? 'Cancelling…' : 'Cancel request'}
          </Button>
        </>
      ) : confirming ? (
        <>
          <p className={styles.text}>
            Your account, linked brokerages, accounts, holdings, transactions, messages and alerts
            will be deleted for good. Your brokerage accounts themselves are not touched.
          </p>
          <div className={styles.row}>
            <Button variant="danger" disabled={busy} onClick={() => send('POST')}>
              {busy ? 'Sending…' : 'Yes, request deletion'}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setConfirming(false)}>
              Keep my account
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className={styles.text}>
            Ask for your account and all its data to be deleted. You can cancel until it is done.
          </p>
          <Button variant="secondary" onClick={() => setConfirming(true)}>
            Request account deletion
          </Button>
        </>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </Card>
  );
}
