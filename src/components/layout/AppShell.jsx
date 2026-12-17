'use client';

import { Suspense } from 'react';
import { AutoSyncGuard } from '@/components/auth/AutoSyncGuard';
import { BiometricLockGuard } from '@/components/auth/BiometricLockGuard';
import { IdleLogoutGuard } from '@/components/auth/IdleLogoutGuard';
import { AssistantDrawer } from '@/components/assistant/AssistantDrawer';
import { TopNav } from './TopNav';
import { PushPromptBanner } from './PushPromptBanner';
import styles from './AppShell.module.css';

export function AppShell({
  alertCount = 0,
  hasConnectedSnaptrade = false,
  lastSyncedAt = null,
  children,
}) {
  return (
    <div className={styles.shell}>
      <Suspense fallback={<header style={{ height: 'var(--nav-height)' }} />}>
        <TopNav alertCount={alertCount} />
      </Suspense>
      <Suspense fallback={null}>
        <BiometricLockGuard />
        <IdleLogoutGuard />
        <AutoSyncGuard enabled={hasConnectedSnaptrade} lastSyncedAt={lastSyncedAt} />
      </Suspense>
      <main className={styles.main}>
        <PushPromptBanner />
        {children}
      </main>
      <Suspense fallback={null}>
        <AssistantDrawer />
      </Suspense>
    </div>
  );
}
