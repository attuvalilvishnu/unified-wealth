'use client';

import { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import { AutoSyncGuard } from '@/components/auth/AutoSyncGuard';
import { BiometricLockGuard } from '@/components/auth/BiometricLockGuard';
import { IdleLogoutGuard } from '@/components/auth/IdleLogoutGuard';
import { AssistantDrawer } from '@/components/assistant/AssistantDrawer';
import { TopNav } from './TopNav';
import { PushPromptBanner } from './PushPromptBanner';
import styles from './AppShell.module.css';

function PageTransition({ children }) {
  const pathname = usePathname();
  return (
    <div key={pathname} className={styles.pageTransition}>
      {children}
    </div>
  );
}

export function AppShell({
  alertCount = 0,
  unreadMessageCount = 0,
  hasConnectedSnaptrade = false,
  lastSyncedAt = null,
  children,
}) {
  return (
    <div className={styles.shell}>
      <Suspense fallback={<header style={{ height: 'var(--nav-height)' }} />}>
        <TopNav alertCount={alertCount} unreadMessageCount={unreadMessageCount} />
      </Suspense>
      <Suspense fallback={null}>
        <BiometricLockGuard />
        <IdleLogoutGuard />
        <AutoSyncGuard enabled={hasConnectedSnaptrade} lastSyncedAt={lastSyncedAt} />
      </Suspense>
      <main className={styles.main}>
        <PushPromptBanner />
        <Suspense fallback={children}>
          <PageTransition>{children}</PageTransition>
        </Suspense>
      </main>
      <Suspense fallback={null}>
        <AssistantDrawer />
      </Suspense>
    </div>
  );
}
