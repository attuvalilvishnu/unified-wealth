'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Card } from '@/components/common/Card';
import { PillSwitch } from '@/components/common/PillSwitch';
import { usePreferences } from '@/components/layout/PreferencesContext';
import styles from './SettingsView.module.css';

/** Switches between the default Dashboard and the user's own. Theirs is kept either way. */
export function DashboardLayoutCard() {
  const { dashboardLayout, setDashboardLayout } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const change = async (isMine) => {
    setError('');
    setBusy(true);
    try {
      await setDashboardLayout({ ...dashboardLayout, isMine });
    } catch (err) {
      setError(err?.message || 'Could not save your choice.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Dashboard layout">
      <div className={styles.form}>
        <div>
          <PillSwitch
            label="Dashboard layout"
            value={dashboardLayout.isMine}
            disabled={busy}
            onChange={change}
            options={[
              [false, 'Default'],
              [true, 'My layout'],
            ]}
          />
        </div>
        <p className={styles.muted}>
          Your own layout is kept when you switch to Default. To move or hide sections, tap the
          layout icon at the top of the{' '}
          <Link href="/dashboard" className={styles.inlineLink}>
            Dashboard
          </Link>
          .
        </p>
        {error && (
          <p className={styles.errorMsg} role="alert">
            {error}
          </p>
        )}
      </div>
    </Card>
  );
}
