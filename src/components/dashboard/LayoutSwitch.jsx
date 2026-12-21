'use client';

import { useState } from 'react';
import { PillSwitch } from '@/components/common/PillSwitch';
import { usePreferences } from '@/components/layout/PreferencesContext';
import styles from './CustomizeDashboard.module.css';

/**
 * Switches at once between the default Dashboard and the user's own, which is kept either way.
 * `inline` is the small one beside the Dashboard title.
 */
export function LayoutSwitch({ inline = false }) {
  const { dashboardLayout, setDashboardLayout } = usePreferences();
  const [error, setError] = useState('');

  const change = async (isMine) => {
    setError('');
    try {
      await setDashboardLayout({ ...dashboardLayout, isMine });
    } catch (err) {
      setError(err?.message || 'Could not save your choice.');
    }
  };

  return (
    <div className={inline ? styles.inlineSwitch : styles.switch}>
      <PillSwitch
        label="Dashboard layout"
        value={dashboardLayout.isMine}
        onChange={change}
        options={[
          [false, 'Default'],
          [true, 'My layout'],
        ]}
      />
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
