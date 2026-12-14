'use client';

import { TopNav } from './TopNav';
import styles from './AppShell.module.css';

export function AppShell({ alertCount = 0, children }) {
  return (
    <div className={styles.shell}>
      <TopNav alertCount={alertCount} />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
