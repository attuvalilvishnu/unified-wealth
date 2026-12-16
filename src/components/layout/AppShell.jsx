'use client';

import { Suspense } from 'react';
import { IdleLogoutGuard } from '@/components/auth/IdleLogoutGuard';
import { AssistantDrawer } from '@/components/assistant/AssistantDrawer';
import { TopNav } from './TopNav';
import styles from './AppShell.module.css';

export function AppShell({ alertCount = 0, children }) {
  return (
    <div className={styles.shell}>
      <Suspense fallback={<header style={{ height: 'var(--nav-height)' }} />}>
        <TopNav alertCount={alertCount} />
      </Suspense>
      <Suspense fallback={null}>
        <IdleLogoutGuard />
      </Suspense>
      <main className={styles.main}>{children}</main>
      <AssistantDrawer />
    </div>
  );
}
