'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, Fingerprint, LogOut, Moon, Sun } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { clearStoredActivity } from '@/components/auth/IdleLogoutGuard';
import {
  disableBiometricLock,
  isBiometricEnabled,
  isBiometricSupported,
  registerBiometricLock,
} from '@/lib/auth/biometric';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { RelativeTime } from '@/components/common/RelativeTime';
import { formatShortDate } from '@/utils/format';
import styles from './SettingsView.module.css';

export function SettingsView({
  connections = [],
  csvHistory = [],
  onSavePreferences,
}) {
  const router = useRouter();
  const { displayCurrency, setDisplayCurrency, theme, setTheme, user } = usePreferences();

  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [sharePortfolioPct, setSharePortfolioPct] = useState(user?.sharePortfolioPct !== false);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [biometricEnabled, setBiometricEnabled] = useState(() => isBiometricEnabled());
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [biometricMsg, setBiometricMsg] = useState('');
  const [pushSupported] = useState(
    () =>
      typeof window !== 'undefined' &&
      'serviceWorker' in navigator &&
      'PushManager' in window &&
      Boolean(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY)
  );
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState('');

  useEffect(() => {
    isBiometricSupported().then(setBiometricSupported);
    if (pushSupported) {
      navigator.serviceWorker
        .getRegistration('/sw.js')
        .then((reg) => reg?.pushManager?.getSubscription())
        .then((sub) => {
          if (sub) setPushEnabled(true);
        })
        .catch(() => {});
    }
  }, [pushSupported]);

  const handleTogglePush = async () => {
    setPushMsg('');
    setPushBusy(true);
    try {
      await navigator.serviceWorker.register('/sw.js');
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      if (pushEnabled && existing) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: existing.endpoint }),
        });
        await existing.unsubscribe();
        setPushEnabled(false);
        setPushMsg('Push notifications disabled on this device.');
        return;
      }

      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        setPushMsg('Notification permission was denied in browser settings.');
        return;
      }

      const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      const pad = '='.repeat((4 - (vapidPublicKey.length % 4)) % 4);
      const base64 = (vapidPublicKey + pad).replace(/-/g, '+').replace(/_/g, '/');
      const raw = atob(base64);
      const appServerKey = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) appServerKey[i] = raw.charCodeAt(i);

      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey,
      });

      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub.toJSON()),
      });
      if (!res.ok) throw new Error('Failed to save push subscription.');
      setPushEnabled(true);
      setPushMsg('Push notifications enabled! Tap "Send Test" to verify.');
    } catch (err) {
      setPushMsg(err?.message || 'Could not configure push notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleSendTestPush = async () => {
    setPushMsg('');
    setPushBusy(true);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to send test notification.');
      setPushMsg(
        data.sent > 0
          ? `Test notification sent to ${data.sent} device(s).`
          : 'No active push subscription found on server. Try disabling and re-enabling.'
      );
    } catch (err) {
      setPushMsg(err?.message || 'Could not send test notification.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleToggleBiometric = async () => {
    setBiometricMsg('');
    if (biometricEnabled) {
      disableBiometricLock();
      setBiometricEnabled(false);
      setBiometricMsg('Touch ID / Face ID lock disabled on this device.');
      return;
    }

    setBiometricBusy(true);
    try {
      await registerBiometricLock(user?.email || displayName || 'UnifiedWealth');
      setBiometricEnabled(true);
      setBiometricMsg('Touch ID / Face ID lock enabled for this device.');
    } catch (err) {
      setBiometricMsg(err?.message || 'Could not enable Touch ID lock.');
    } finally {
      setBiometricBusy(false);
    }
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSavedMsg('');
    setErrorMsg('');

    if (!onSavePreferences) {
      setSavedMsg('Preferences applied for this browser session.');
      return;
    }

    setSaving(true);
    try {
      await onSavePreferences({
        displayName: displayName.trim(),
        preferredCurrency: displayCurrency,
        themePreference: theme,
        sharePortfolioPct,
      });
      setSavedMsg('Settings saved to your profile.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleLogout = async () => {
    clearStoredActivity();
    await fetch('/api/auth/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Settings</h1>
          <p className={styles.subtitle}>
            Profile preferences, default reporting currency, theme, brokerage links, and CSV imports.
          </p>
        </div>

        <Button variant="danger" onClick={handleLogout}>
          <LogOut size={15} />
          <span>Log out</span>
        </Button>
      </header>

      <div className={styles.grid}>
        <Card title="Profile & Display Preferences">
          <form className={styles.form} onSubmit={handleSave}>
            <label className={styles.field}>
              <span className={styles.label}>Account Email</span>
              <input className={styles.input} value={user?.email || 'Not signed in'} disabled />
            </label>

            <label className={styles.field}>
              <span className={styles.label}>Display Name</span>
              <input
                className={styles.input}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
              />
            </label>

            <div className={styles.field}>
              <span className={styles.label}>Reporting Currency</span>
              <div className={styles.segmented}>
                {['CAD', 'USD'].map((curr) => (
                  <button
                    key={curr}
                    type="button"
                    className={`${styles.segBtn} ${
                      displayCurrency === curr ? styles.segBtnActive : ''
                    }`}
                    onClick={() => setDisplayCurrency(curr)}
                  >
                    {curr === 'CAD' ? 'CAD (Canadian Dollar)' : 'USD (US Dollar)'}
                  </button>
                ))}
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Theme Preference</span>
              <div className={styles.segmented}>
                <button
                  type="button"
                  className={`${styles.segBtn} ${theme === 'dark' ? styles.segBtnActive : ''}`}
                  onClick={() => setTheme('dark')}
                >
                  <Moon size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                  Dark (Default)
                </button>
                <button
                  type="button"
                  className={`${styles.segBtn} ${theme === 'light' ? styles.segBtnActive : ''}`}
                  onClick={() => setTheme('light')}
                >
                  <Sun size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                  Light
                </button>
              </div>
            </div>

            <div className={styles.field}>
              <span className={styles.label}>Community Allocation Sharing (% Only)</span>
              <div className={styles.segmented}>
                <button
                  type="button"
                  className={`${styles.segBtn} ${sharePortfolioPct ? styles.segBtnActive : ''}`}
                  onClick={() => setSharePortfolioPct(true)}
                >
                  Share % Only
                </button>
                <button
                  type="button"
                  className={`${styles.segBtn} ${!sharePortfolioPct ? styles.segBtnActive : ''}`}
                  onClick={() => setSharePortfolioPct(false)}
                >
                  Private
                </button>
              </div>
            </div>

            {savedMsg && <p className={styles.statusMsg}>{savedMsg}</p>}
            {errorMsg && <p className={styles.errorMsg}>{errorMsg}</p>}

            <div>
              <Button variant="solid" type="submit" disabled={saving}>
                {saving ? 'Saving…' : 'Save Preferences'}
              </Button>
            </div>
          </form>
        </Card>

        <Card title="Push Notifications (Outside App)">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)' }}>
              Receive mobile &amp; desktop notifications when you get a new message, even when
              UnifiedWealth is closed. (On iPhone, open from your Home Screen app icon.)
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <Badge tone={pushEnabled ? 'emerald' : 'neutral'}>
                {pushEnabled ? 'Subscribed' : 'Off'}
              </Badge>
              {pushSupported ? (
                <>
                  <Button
                    type="button"
                    variant={pushEnabled ? 'secondary' : 'primary'}
                    size="sm"
                    disabled={pushBusy}
                    onClick={handleTogglePush}
                  >
                    <Bell size={14} />
                    <span>
                      {pushBusy
                        ? 'Updating…'
                        : pushEnabled
                          ? 'Disable Push Notifications'
                          : 'Enable Push Notifications'}
                    </span>
                  </Button>
                  {pushEnabled && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={pushBusy}
                      onClick={handleSendTestPush}
                    >
                      Send Test
                    </Button>
                  )}
                </>
              ) : (
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Requires HTTPS / Home Screen PWA and VAPID keys.
                </span>
              )}
            </div>
            {pushMsg && <p className={styles.statusMsg}>{pushMsg}</p>}
          </div>
        </Card>

        <Card title="Mobile Touch ID / Face ID Lock">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)' }}>
              Require Touch ID, Face ID, or device fingerprint whenever you reopen UnifiedWealth on
              this phone or browser.
            </p>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <Badge tone={biometricEnabled ? 'emerald' : 'neutral'}>
                {biometricEnabled ? 'Enabled on this device' : 'Disabled'}
              </Badge>
              {biometricSupported || biometricEnabled ? (
                <Button
                  type="button"
                  variant={biometricEnabled ? 'secondary' : 'primary'}
                  size="sm"
                  disabled={biometricBusy}
                  onClick={handleToggleBiometric}
                >
                  <Fingerprint size={14} />
                  <span>
                    {biometricBusy
                      ? 'Prompting…'
                      : biometricEnabled
                        ? 'Disable Touch ID Lock'
                        : 'Enable Touch ID / Face ID'}
                  </span>
                </Button>
              ) : (
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Available on mobile &amp; tablet app only.
                </span>
              )}
            </div>
            {biometricMsg && <p className={styles.statusMsg}>{biometricMsg}</p>}
          </div>
        </Card>

        <Card
          title="Brokerage Connections"
          actions={
            <Link href="/accounts">
              <Button variant="secondary" size="sm">
                Manage Accounts
              </Button>
            </Link>
          }
        >
          {connections.length === 0 ? (
            <EmptyState
              title="No brokerages connected"
              description="Visit Accounts to link Questrade or Wealthsimple via SnapTrade."
            />
          ) : (
            <div className={styles.historyList}>
              {connections.map((c) => (
                <div key={c.id} className={styles.historyRow}>
                  <div>
                    <strong>{c.brokerageName}</strong>
                    <div className={styles.muted}>
                      {c.provider} · Last synced <RelativeTime date={c.lastSyncedAt} />
                    </div>
                  </div>
                  <Badge tone={c.connectionStatus === 'connected' ? 'emerald' : 'neutral'} dot>
                    {c.connectionStatus}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card
        title="CSV Import History"
        actions={
          <Link href="/accounts?action=csv">
            <Button variant="secondary" size="sm">
              Import CSV
            </Button>
          </Link>
        }
      >
        {csvHistory.length === 0 ? (
          <EmptyState
            title="No CSV imports recorded"
            description="Uploaded Questrade and Wealthsimple CSV files and validation summaries appear here."
          />
        ) : (
          <div className={styles.historyList}>
            {csvHistory.map((item) => (
              <div key={item.id} className={styles.historyRow}>
                <div>
                  <strong>{item.filename}</strong>
                  <div className={styles.muted}>
                    {item.brokerage} ({item.importType}) · {formatShortDate(item.createdAt)}
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={styles.muted}>
                    {item.importedRows} imported · {item.rejectedRows} rejected
                  </span>
                  <Badge tone={item.importStatus === 'completed' ? 'emerald' : 'amber'}>
                    {item.importStatus}
                  </Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
