'use client';

import { useState } from 'react';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { RelativeTime } from '@/components/common/RelativeTime';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { clockText, LOW_CASH_TIMES } from '@/lib/push/alertSchedule';
import styles from './AdminSchedule.module.css';

function LastRun({ job }) {
  if (!job.active) return <Badge tone="neutral">Paused</Badge>;
  if (!job.lastRun) return <span className={styles.muted}>Not run yet</span>;
  return (
    <span className={styles.lastRun}>
      <RelativeTime date={job.lastRun} />
      {job.lastStatus === 'failed' && <Badge tone="red">Failed</Badge>}
    </span>
  );
}

/** When the automatic notifications go out, and the default time of the low-cash warning. */
export function AdminSchedule({ jobs, defaultLowCashTime }) {
  const { setDefaultLowCashTime } = usePreferences();
  const [time, setTime] = useState(defaultLowCashTime);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const save = async (event) => {
    const next = Number(event.target.value);
    const before = time;
    setTime(next);
    setBusy(true);
    setNote('');
    setError('');
    try {
      const res = await fetch('/api/admin/schedule', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ defaultLowCashTime: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the time.');
      setDefaultLowCashTime(data.defaultLowCashTime);
      setNote(`Saved. Members on the default now get it at ${clockText(data.defaultLowCashTime)}.`);
    } catch (err) {
      setTime(before);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="Schedule"
      subtitle="New York time (ET). Market messages go out on market days only."
    >
      <div className={styles.defaultRow}>
        <span>
          Low-cash warning, default time
          <span className={styles.muted}>For members who did not pick their own in Settings</span>
        </span>
        <select
          className={styles.select}
          aria-label="Default time of the low-cash warning"
          value={time}
          disabled={busy}
          onChange={save}
        >
          {LOW_CASH_TIMES.map((minute) => (
            <option key={minute} value={minute}>
              {clockText(minute)}
            </option>
          ))}
        </select>
      </div>
      {note && (
        <p className={styles.done} role="status">
          {note}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      {jobs ? (
        <ul className={styles.jobs} aria-label="Scheduled jobs">
          {jobs.map((job) => (
            <li key={job.id} className={styles.job}>
              <span>
                {job.name}
                <span className={styles.muted}>{job.when}</span>
              </span>
              <LastRun job={job} />
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.muted}>Could not read the scheduled jobs.</p>
      )}
    </Card>
  );
}
