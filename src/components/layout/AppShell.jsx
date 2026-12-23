'use client';

import { Suspense } from 'react';
import { usePathname } from 'next/navigation';
import { AutoSyncGuard } from '@/components/auth/AutoSyncGuard';
import { BiometricLockGuard } from '@/components/auth/BiometricLockGuard';
import { IdleLogoutGuard } from '@/components/auth/IdleLogoutGuard';
import { AssistantDrawer } from '@/components/assistant/AssistantDrawer';
import { useSettingsPopup } from '@/components/settings/SettingsPopup';
import { useRememberPreviousPage } from '@/lib/hooks/usePreviousPage';
import { TopNav } from './TopNav';
import { NavProgress } from './NavProgress';
import { PushKeeper } from './PushKeeper';
import { PresencePing } from './PresencePing';
import { PushPromptBanner } from './PushPromptBanner';
import styles from './AppShell.module.css';

function RememberPreviousPage() {
  useRememberPreviousPage();
  return null;
}

function PageTransition({ children }) {
  const pathname = usePathname();
  return (
    <div key={pathname} className={styles.pageTransition}>
      {children}
    </div>
  );
}

export function AppShell({
  unreadMessageCount = 0,
  hasConnectedSnaptrade = false,
  lastSyncedAt = null,
  children,
}) {
  const settings = useSettingsPopup();
  return (
    <div className={styles.shell} onClickCapture={settings.onClickCapture}>
      <Suspense fallback={<header style={{ height: 'var(--nav-height)' }} />}>
        <TopNav unreadMessageCount={unreadMessageCount} />
      </Suspense>
      <Suspense fallback={null}>
        <BiometricLockGuard />
        <IdleLogoutGuard />
        <AutoSyncGuard enabled={hasConnectedSnaptrade} lastSyncedAt={lastSyncedAt} />
        <RememberPreviousPage />
        <NavProgress />
      </Suspense>
      <main className={styles.main}>
        <PushPromptBanner />
        <PushKeeper />
        <PresencePing />
        <Suspense fallback={children}>
          <PageTransition>{children}</PageTransition>
        </Suspense>
      </main>
      <Suspense fallback={null}>
        <AssistantDrawer />
      </Suspense>
      {settings.popup}
    </div>
  );
}
