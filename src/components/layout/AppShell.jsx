'use client';

import { IdleLogoutGuard } from '@/components/auth/IdleLogoutGuard';
import { TopNav } from './TopNav';
import styles from './AppShell.module.css';

export function AppShell({ alertCount = 0, children }) {
  return (
    <div className={styles.shell}>
      <TopNav alertCount={alertCount} />
      <IdleLogoutGuard />
      <main className={styles.main}>{children}</main>
    </div>
  );
}
