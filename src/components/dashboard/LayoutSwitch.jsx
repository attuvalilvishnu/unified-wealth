'use client';

import { useState } from 'react';
import { PillSwitch } from '@/components/common/PillSwitch';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { DEFAULT_CHOICE, newLayout } from '@/lib/portfolio/dashboardLayout';
import { LayoutPicker } from './LayoutPicker';
import { LayoutTabs } from './LayoutTabs';
import styles from './CustomizeDashboard.module.css';

// Picking "My layout" before there is any layout makes the first one.
const FIRST = '__first__';

/**
 * Picks the layout this device shows, at once: the default or one of the user's, which are kept
 * either way. `inline` is the small one beside the Dashboard title.
 */
export function LayoutSwitch({ inline = false }) {
  const { dashboards, dashboardChoice, chooseDashboardLayout, saveDashboards } = usePreferences();
  const [error, setError] = useState('');
  const { layouts } = dashboards;

  const change = async (choice) => {
    setError('');
    if (choice !== FIRST) {
      chooseDashboardLayout(choice);
      return;
    }
    const layout = { ...newLayout(dashboards), id: 'mine', name: 'My layout' };
    const saving = saveDashboards({ ...dashboards, layouts: [layout] });
    chooseDashboardLayout(layout.id);
    try {
      await saving;
    } catch (err) {
      setError(err?.message || 'Could not save your layout.');
    }
  };

  return (
    <div className={inline ? styles.inlineSwitch : styles.switch}>
      {!inline ? (
        // In the window and in Settings: a tab for each, the rest under More.
        <LayoutTabs
          options={[
            [DEFAULT_CHOICE, 'Default'],
            ...(layouts.length > 0
              ? layouts.map((layout) => [layout.id, layout.name])
              : [[FIRST, '+ New layout']]),
          ]}
          value={dashboardChoice}
          onChange={change}
        />
      ) : layouts.length === 0 ? null : layouts.length > 1 ? (
        <LayoutPicker layouts={layouts} value={dashboardChoice} onChange={change} />
      ) : (
        <PillSwitch
          label="Dashboard layout"
          value={dashboardChoice}
          onChange={change}
          options={[
            [DEFAULT_CHOICE, 'Default'],
            [layouts[0]?.id ?? FIRST, layouts[0]?.name ?? 'My layout'],
          ]}
        />
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
