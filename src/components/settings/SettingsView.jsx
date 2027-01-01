'use client';

import { useEffect, useState, useSyncExternalStore, useRef } from 'react';
import { useSwipeTabs } from '@/lib/hooks/useSwipeTabs';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell, Fingerprint, Moon, RotateCcw, Save, Sun, X } from 'lucide-react';
import { DashboardLayoutCard } from './DashboardLayoutCard';
import { PageHeader } from '@/components/common/PageHeader';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { PillSwitch } from '@/components/common/PillSwitch';
import { EmptyState } from '@/components/common/EmptyState';
import { PasswordInput } from '@/components/common/PasswordInput';
import { sortByBrokerage } from '@/lib/portfolio/brokerages';
import { createClient } from '@/lib/supabase/client';
import {
  disableBiometricLock,
  isBiometricEnabled,
  isBiometricSupported,
  registerBiometricLock,
} from '@/lib/auth/biometric';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { ALERT_KINDS } from '@/lib/push/alertKinds';
import { clockText, LOW_CASH_TIMES } from '@/lib/push/alertSchedule';
import {
  ensurePush,
  resaveExistingPush,
  isPushSupported,
  subscribeToPush,
  unsubscribeFromPush,
} from '@/lib/push/client';
import { WEALTHSIMPLE_RATES_DATE } from '@/lib/portfolio/wealthsimplePlan';
import { formatCurrency, formatShortDate, formatInView } from '@/utils/format';
import { statementDate } from '@/lib/portfolio/planAccounts';
import { previousPage } from '@/lib/hooks/usePreviousPage';
import { BrokerageConnectionRow } from './BrokerageConnectionRow';
import { DeleteAccountCard } from './DeleteAccountCard';
import styles from './SettingsView.module.css';

// Imports shown at a time in the history.
const HISTORY_PAGE = 3;

const noopSubscribe = () => () => {};
const getServerFalse = () => false;

const ON_OFF = [
  [true, 'On'],
  [false, 'Off'],
];

// Default follows the time the admin sets; Custom is the member's own.
const DEFAULT_CUSTOM = [
  ['default', 'Default'],
  ['custom', 'Custom'],
];

const TABS = [
  ['profile', 'Profile'],
  ['notifications', 'Notifications'],
  ['brokerages', 'Brokerages'],
  ['security', 'Security'],
];
// Parts that are opened directly (/settings#id) and the tab they are on.
const SECTION_TABS = { preferences: 'profile', 'wealthsimple-plan': 'profile' };

export function SettingsView({
  fxRate = null,
  connections = [],
  csvHistory = [],
  craImports = [],
  // Shown in place of the brokerages and imports until they are there.
  loadingNote = '',
  // The id of the part to show first.
  section = '',
  onClose,
  onSavePreferences,
}) {
  // On a phone, a swipe across the page moves between the tabs.
  const swipeTabsRef = useRef(null);
  useSwipeTabs(swipeTabsRef);
  const router = useRouter();
  const { displayCurrency, setDisplayCurrency, theme, setTheme, user, wealthsimplePlan, setWealthsimplePlan, wealthsimpleRates, showAiButton, setShowAiButton, showMutualFunds, setShowMutualFunds, marketAlerts, setMarketAlerts, pushOff, setPushAlert, lowCashTime, setLowCashTime, defaultLowCashTime, priceAlerts } =
    usePreferences();
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [planBusy, setPlanBusy] = useState(false);
  const [planMsg, setPlanMsg] = useState('');
  const [planError, setPlanError] = useState('');

  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [sharePortfolioPct, setSharePortfolioPct] = useState(user?.sharePortfolioPct !== false);
  const [sharePortfolioValue, setSharePortfolioValue] = useState(
    user?.sharePortfolioValue === true && user?.sharePortfolioPct !== false
  );
  // Saved the moment it is changed, like the Face ID lock
  const [shareFinancesWithSpouse, setShareFinancesWithSpouse] = useState(user?.shareFinancesWithSpouse !== false);
  const [spouseShareBusy, setSpouseShareBusy] = useState(false);
  const [spouseShareMsg, setSpouseShareMsg] = useState('');
  const changeSpouseShare = async (value) => {
    if (value === shareFinancesWithSpouse || spouseShareBusy) return;
    setSpouseShareBusy(true);
    setSpouseShareMsg('');
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareFinancesWithSpouse: value }),
      });
      if (!res.ok) throw new Error('not saved');
      setShareFinancesWithSpouse(value);
      setSpouseShareMsg('Saved');
    } catch {
      setSpouseShareMsg('Could not save. Try again.');
    } finally {
      setSpouseShareBusy(false);
    }
  };
  // What is saved now; the save button stays quiet until something differs from it.
  const [saved, setSaved] = useState(() => ({
    displayName,
    preferredCurrency: user?.preferredCurrency || displayCurrency,
    themePreference: user?.themePreference || theme,
    sharePortfolioPct,
    sharePortfolioValue,
  }));
  const preferences = {
    displayName: displayName.trim(),
    preferredCurrency: displayCurrency,
    themePreference: theme,
    sharePortfolioPct,
    sharePortfolioValue,
  };
  const hasChanges = Object.keys(preferences).some((key) => preferences[key] !== saved[key]);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [biometricSupported, setBiometricSupported] = useState(false);
  const initialBiometricEnabled = useSyncExternalStore(
    noopSubscribe,
    isBiometricEnabled,
    getServerFalse
  );
  const [biometricOverride, setBiometricOverride] = useState(null);
  const biometricEnabled =
    biometricOverride !== null ? biometricOverride : initialBiometricEnabled;
  const setBiometricEnabled = setBiometricOverride;
  const [biometricBusy, setBiometricBusy] = useState(false);
  const [biometricMsg, setBiometricMsg] = useState('');
  const pushSupported = useSyncExternalStore(noopSubscribe, isPushSupported, getServerFalse);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMsg, setPushMsg] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState('');
  const [passwordError, setPasswordError] = useState('');

  // The tab follows a part opened directly; otherwise the one picked stays.
  const [tabState, setTabState] = useState(() => ({
    section,
    tab: SECTION_TABS[section] || 'profile',
  }));
  let tab = tabState.tab;
  if (section && section !== tabState.section) {
    tab = SECTION_TABS[section] || 'profile';
    setTabState({ section, tab });
  }
  const setTab = (next) => setTabState((current) => ({ ...current, tab: next }));
  useEffect(() => {
    if (section) document.getElementById(section)?.scrollIntoView?.({ block: 'center' });
  }, [section]);

  useEffect(() => {
    isBiometricSupported().then(setBiometricSupported);
    if (pushSupported) {
      // Also gives the server this device's address again, in case it lost it.
      resaveExistingPush()
        .then((subscribed) => {
          if (subscribed) setPushEnabled(true);
        })
        .catch(() => {});
    }
  }, [pushSupported]);

  const handleTogglePush = async () => {
    setPushMsg('');
    setPushBusy(true);
    try {
      if (pushEnabled) {
        await unsubscribeFromPush();
        setPushEnabled(false);
        setPushMsg('Push notifications disabled on this device.');
        return;
      }

      const result = await subscribeToPush();
      if (!result.ok) {
        setPushMsg(result.reason || 'Notification permission was denied in browser settings.');
        return;
      }

      setPushEnabled(true);
      setPushMsg('Push notifications enabled! Tap "Send test" to verify.');
    } catch (err) {
      setPushMsg(err?.message || 'Could not configure push notifications.');
    } finally {
      setPushBusy(false);
    }
  };

  const handleMarketAlerts = async (on) => {
    if (on === marketAlerts) return;
    setPushMsg('');
    setPushBusy(true);
    try {
      // Without notifications on any device, nothing would arrive.
      if (on && !pushEnabled) {
        const push = await ensurePush();
        if (!push.anywhere) {
          setPushMsg(push.reason);
          return;
        }
        if (push.here) setPushEnabled(true);
      }
      await setMarketAlerts(on);
      setPushMsg(
        on
          ? 'You will get a notification when the market opens and when it closes.'
          : 'Market notifications are off.'
      );
    } catch (err) {
      setPushMsg(err?.message || 'Could not save your choice.');
    } finally {
      setPushBusy(false);
    }
  };

  const handlePushAlert = async (kind, on) => {
    setPushMsg('');
    setPushBusy(true);
    try {
      await setPushAlert(kind, on);
      setPushMsg('Saved.');
    } catch (err) {
      setPushMsg(err?.message || 'Could not save your choice.');
    } finally {
      setPushBusy(false);
    }
  };

  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleMsg, setScheduleMsg] = useState('');
  // Null goes back to the default the admin sets.
  const saveLowCashTime = async (minute) => {
    setScheduleMsg('');
    setScheduleBusy(true);
    try {
      await setLowCashTime(minute);
      setScheduleMsg(
        minute === null
          ? `Saved. You now follow the default (${clockText(defaultLowCashTime)}).`
          : 'Saved.'
      );
    } catch (err) {
      setScheduleMsg(err?.message || 'Could not save the time.');
    } finally {
      setScheduleBusy(false);
    }
  };

  // Only the notifications this member turned on.
  const syncKinds = ALERT_KINDS.filter(
    ({ kind }) =>
      ['deposits', 'dividends', 'trades', 'milestones'].includes(kind) && !pushOff.includes(kind)
  ).map(({ label }) => label.toLowerCase());
  const scheduleRows = [
    !pushOff.includes('low_cash') && {
      id: 'low_cash',
      label: 'Low cash before a recurring buy',
      note:
        lowCashTime === null
          ? 'On the morning of the buy. Default follows the app’s time'
          : `On the morning of the buy, at your own time. Default is ${clockText(defaultLowCashTime)}`,
    },
    marketAlerts && {
      id: 'market',
      label: 'Market open and close',
      note: 'Set by the market; 1 p.m. close on short days',
      time: '9:30 a.m. · 4 p.m.',
    },
    syncKinds.length > 0 && {
      id: 'sync',
      label: syncKinds.join(', ').replace(/^./, (c) => c.toUpperCase()),
      note: 'When your brokerages sync',
      time: 'Every 30 min',
    },
    priceAlerts.length > 0 && {
      id: 'price',
      label: 'Price alerts',
      note: 'Checked against the latest prices',
      time: 'Every 15 min',
    },
  ].filter(Boolean);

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

    setSaving(true);
    try {
      // Without a login they only count for this visit.
      await onSavePreferences?.(preferences);
      setSaved(preferences);
      setSavedMsg('Saved');
    } catch (err) {
      setErrorMsg(err.message || 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  };

  /** Puts back what is saved. */
  const handleReset = () => {
    setDisplayName(saved.displayName);
    setDisplayCurrency(saved.preferredCurrency);
    setTheme(saved.themePreference);
    setSharePortfolioPct(saved.sharePortfolioPct);
    setSharePortfolioValue(saved.sharePortfolioValue);
    setSavedMsg('');
    setErrorMsg('');
  };

  const handlePlanChange = async (plan) => {
    if (plan === wealthsimplePlan?.plan) return;
    setPlanMsg('');
    setPlanError('');
    setPlanBusy(true);
    try {
      await setWealthsimplePlan(plan);
      setPlanMsg('Saved. Your interest rates are updated.');
    } catch (err) {
      setPlanError(err?.message || 'Could not save your plan.');
    } finally {
      setPlanBusy(false);
    }
  };
  const [fundsBusy, setFundsBusy] = useState(false);
  const [fundsError, setFundsError] = useState('');
  const handleMutualFundsChange = async (show) => {
    if (show === showMutualFunds) return;
    setFundsError('');
    setFundsBusy(true);
    try {
      await setShowMutualFunds(show);
    } catch (err) {
      setFundsError(err?.message || 'Could not save your choice.');
    } finally {
      setFundsBusy(false);
    }
  };
  const handleAiButtonChange = async (show) => {
    if (show === showAiButton) return;
    setAiError('');
    setAiBusy(true);
    try {
      await setShowAiButton(show);
    } catch (err) {
      setAiError(err?.message || 'Could not save your choice.');
    } finally {
      setAiBusy(false);
    }
  };

  // The latest few imports at first; more on asking.
  const [historyShown, setHistoryShown] = useState(HISTORY_PAGE);
  const importHistory = [
    ...csvHistory.map((item) => ({
      id: item.id,
      title: item.statement
        ? `${item.brokerage} ${item.statement.label} statement`
        : item.filename,
      detail: item.statement
        ? [
            item.filename,
            `${formatInView(item.statement.value, 'CAD', displayCurrency, fxRate?.rate)}${
              statementDate(item.statement.asOf) ? ` as of ${statementDate(item.statement.asOf)}` : ''
            }`,
          ].join(' · ')
        : `${item.brokerage} (${item.importType})`,
      result: item.statement
        ? 'Account updated'
        : `${item.importedRows} imported · ${item.rejectedRows} rejected`,
      status: item.importStatus,
      createdAt: item.createdAt,
    })),
    ...craImports.map((item) => ({
      id: item.id,
      title: item.pasted ? `${item.name} (pasted text)` : item.name,
      detail: item.covers,
      result: item.broker
        ? `${item.savedCount} ${item.savedCount === 1 ? 'contribution' : 'contributions'} saved`
        : `${item.savedCount} ${item.savedCount === 1 ? 'total' : 'totals'} saved`,
      status: 'completed',
      createdAt: item.createdAt,
    })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const planRates = wealthsimpleRates.plans[wealthsimplePlan?.plan];

  const handleUpdatePassword = async (e) => {
    e.preventDefault();
    setPasswordMsg('');
    setPasswordError('');

    if (newPassword.length < 8) {
      setPasswordError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Passwords do not match.');
      return;
    }

    const supabase = createClient();
    if (!supabase) {
      setPasswordError('Supabase environment variables are not configured.');
      return;
    }

    setPasswordBusy(true);
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) {
        setPasswordError(error.message || 'Could not update password.');
        return;
      }
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg('Password updated successfully.');
    } finally {
      setPasswordBusy(false);
    }
  };

  const handleSendPasswordReset = async () => {
    setPasswordMsg('');
    setPasswordError('');

    if (!user?.email) {
      setPasswordError('No account email is associated with this session.');
      return;
    }

    const supabase = createClient();
    if (!supabase) {
      setPasswordError('Supabase environment variables are not configured.');
      return;
    }

    setPasswordBusy(true);
    try {
      const redirectTo = `${window.location.origin}/auth/callback?next=/reset-password`;
      const { error } = await supabase.auth.resetPasswordForEmail(user.email, { redirectTo });
      if (error) {
        setPasswordError(error.message || 'Could not send reset email.');
        return;
      }
      setPasswordMsg(`Password reset email sent to ${user.email}.`);
    } finally {
      setPasswordBusy(false);
    }
  };

  return (
    <div className={styles.page}>
      {/* The title and the tabs stay in view while the page scrolls. */}
      <div className={styles.top}>
        <PageHeader className={styles.header} title="Settings">
          <span role="status" className={errorMsg ? styles.errorMsg : styles.statusMsg}>
            {saving ? 'Saving…' : hasChanges ? errorMsg && 'Not saved' : savedMsg}
          </span>
          {hasChanges && (
            <button
              type="button"
              className={styles.closeBtn}
              aria-label="Reset changes"
              title="Reset changes"
              disabled={saving}
              onClick={handleReset}
            >
              <RotateCcw size={17} aria-hidden="true" />
            </button>
          )}
          <button
            type="submit"
            form="preferences"
            className={styles.saveBtn}
            aria-label="Save preferences"
            title="Save preferences"
            disabled={saving || !hasChanges}
          >
            <Save size={17} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="Close settings"
            title="Close"
            onClick={onClose || (() => router.push(previousPage('/settings')))}
          >
            <X size={18} aria-hidden="true" />
          </button>
        </PageHeader>
        <div className={styles.intro}>
          <div className={styles.tabs} ref={swipeTabsRef} role="tablist" aria-label="Settings">
            {TABS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`settings-tab-${key}`}
                aria-controls={`settings-panel-${key}`}
                aria-selected={tab === key}
                className={`${styles.tab} ${tab === key ? styles.tabActive : ''}`}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div
        className={styles.grid}
        role="tabpanel"
        id="settings-panel-profile"
        aria-labelledby="settings-tab-profile"
        hidden={tab !== 'profile'}
      >
        <div className={styles.column}>
          <Card title="Profile & display preferences">
            <form id="preferences" className={styles.form} onSubmit={handleSave}>
              <label className={styles.field}>
                <span className={styles.label}>Account email</span>
                <input className={styles.input} value={user?.email || 'Not signed in'} disabled />
              </label>

              <label className={styles.field}>
                <span className={styles.label}>Display name</span>
                <input
                  className={styles.input}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Your name"
                />
              </label>

              <div className={styles.field}>
                <span className={styles.label}>Reporting currency</span>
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
                <span className={styles.label}>Theme preference</span>
                <div className={styles.segmented}>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${theme === 'dark' ? styles.segBtnActive : ''}`}
                    onClick={() => setTheme('dark')}
                  >
                    <Moon size={14} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                    Dark (default)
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
                <span className={styles.label}>Community allocation sharing (% only)</span>
                <div className={styles.segmented}>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${sharePortfolioPct ? styles.segBtnActive : ''}`}
                    onClick={() => setSharePortfolioPct(true)}
                  >
                    Share % only
                  </button>
                  <button
                    type="button"
                    className={`${styles.segBtn} ${!sharePortfolioPct ? styles.segBtnActive : ''}`}
                    onClick={() => {
                      setSharePortfolioPct(false);
                      setSharePortfolioValue(false);
                    }}
                  >
                    Private
                  </button>
                </div>
              </div>

              <div className={styles.field}>
                <span className={styles.label}>Community dollar totals</span>
                <div className={styles.segmented} role="group" aria-label="Community dollar totals">
                  {[
                    [false, 'Hidden'],
                    [true, 'Show totals'],
                  ].map(([value, label]) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={sharePortfolioValue === value}
                      disabled={value && !sharePortfolioPct}
                      className={`${styles.segBtn} ${
                        sharePortfolioValue === value ? styles.segBtnActive : ''
                      }`}
                      onClick={() => setSharePortfolioValue(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className={styles.muted}>
                  {!sharePortfolioPct
                    ? 'Share your allocation first to show your totals.'
                    : sharePortfolioValue
                      ? 'After you save, every member can see your total portfolio value and all-time return in dollars. With your percentages, they can also work out about how much is in each position.'
                      : 'Only you can see your total portfolio value and all-time return in dollars.'}
                </p>
              </div>

              <div className={styles.field}>
                <span className={styles.label}>Mutual funds in stock lists</span>
                <div className={styles.segmented} role="group" aria-label="Mutual funds in stock lists">
                  {[
                    [false, 'Hide'],
                    [true, 'Show'],
                  ].map(([value, label]) => (
                    <button
                      key={label}
                      type="button"
                      aria-pressed={showMutualFunds === value}
                      disabled={fundsBusy}
                      className={`${styles.segBtn} ${
                        showMutualFunds === value ? styles.segBtnActive : ''
                      }`}
                      onClick={() => handleMutualFundsChange(value)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <p className={styles.muted}>
                  Mutual funds, like a group plan&rsquo;s RRSP or pension, have no live price. Hidden,
                  they are left out of Top holdings and Positions, but still count in your totals and
                  show under Accounts. Saved right away.
                </p>
                {fundsError && (
                  <p className={styles.errorMsg} role="alert">
                    {fundsError}
                  </p>
                )}
              </div>

              {errorMsg && (
                <p className={styles.errorMsg} role="alert">
                  {errorMsg}
                </p>
              )}
            </form>
          </Card>
        </div>

        <div className={styles.column}>
          <Card title="Wealthsimple plan">
            <div id="wealthsimple-plan" className={styles.form}>
              <p className={styles.muted}>
                Sets the interest rate on your Wealthsimple savings and chequing accounts. Premium
                needs $100,000 in assets or $4,000+ a month in direct deposits.
              </p>
              <div className={styles.segmented} role="group" aria-label="Wealthsimple plan">
                {Object.entries(wealthsimpleRates.plans).map(([key, { label }]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={wealthsimplePlan?.plan === key}
                    disabled={planBusy}
                    className={`${styles.segBtn} ${
                      wealthsimplePlan?.plan === key ? styles.segBtnActive : ''
                    }`}
                    onClick={() => handlePlanChange(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className={styles.muted}>
                {planRates
                  ? `Registered savings ${planRates.registered}% · Savings ${planRates.savings}% · Chequing ${planRates.chequing}%`
                  : 'Not set yet'}
              </p>
              <p className={styles.muted}>
                {wealthsimpleRates.live
                  ? 'Rates are checked with Wealthsimple every day.'
                  : `Wealthsimple’s rates as of ${formatShortDate(WEALTHSIMPLE_RATES_DATE)}.`}
              </p>
              {planMsg && (
                <p className={styles.statusMsg} role="status">
                  {planMsg}
                </p>
              )}
              {planError && (
                <p className={styles.errorMsg} role="alert">
                  {planError}
                </p>
              )}
            </div>
          </Card>

          <DashboardLayoutCard />

          <Card title="UnifiedWealth AI">
            <div className={styles.form}>
              <p className={styles.muted}>
                Shows a small AI tab at the side of every page except Community. When it is off, you
                can still open the AI from the top bar.
              </p>
              <div className={styles.segmented} role="group" aria-label="AI button on screen">
                {[
                  [true, 'On'],
                  [false, 'Off'],
                ].map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={showAiButton === value}
                    disabled={aiBusy}
                    className={`${styles.segBtn} ${
                      showAiButton === value ? styles.segBtnActive : ''
                    }`}
                    onClick={() => handleAiButtonChange(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {aiError && (
                <p className={styles.errorMsg} role="alert">
                  {aiError}
                </p>
              )}
            </div>
          </Card>
        </div>
      </div>

      <div
        className={styles.grid}
        role="tabpanel"
        id="settings-panel-notifications"
        aria-labelledby="settings-tab-notifications"
        hidden={tab !== 'notifications'}
      >
        <Card title="Push notifications (outside the app)">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <p style={{ margin: 0, fontSize: '13px', color: 'var(--text-secondary)' }}>
              Get notifications on your phone or computer, even when UnifiedWealth is closed. (On iPhone, open from your Home Screen app icon.)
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
                          ? 'Disable push notifications'
                          : 'Enable push notifications'}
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
                      Send test
                    </Button>
                  )}
                </>
              ) : (
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>
                  Requires HTTPS / Home Screen PWA and VAPID keys.
                </span>
              )}
            </div>
            {!pushEnabled && (
              <p className={styles.alertNote}>
                Push notifications are off on this device, so nothing arrives here yet.
              </p>
            )}
            <p className={styles.alertNote}>These switches save right away.</p>
            <ul className={styles.alertList}>
              <li className={styles.alertRow}>
                <span>
                  Market open and close
                  <span className={styles.alertNote}>With how your day went, at the close</span>
                </span>
                <PillSwitch
                  label="Market open and close"
                  value={marketAlerts}
                  disabled={pushBusy}
                  onChange={handleMarketAlerts}
                  options={ON_OFF}
                />
              </li>
              {ALERT_KINDS.map(({ kind, label }) => (
                <li key={kind} className={styles.alertRow}>
                  <span>{label}</span>
                  <PillSwitch
                    label={label}
                    value={!pushOff.includes(kind)}
                    disabled={pushBusy}
                    onChange={(on) => handlePushAlert(kind, on)}
                    options={ON_OFF}
                  />
                </li>
              ))}
              <li className={styles.alertRow}>
                <span>
                  Price alerts
                  <span className={styles.alertNote}>
                    {priceAlerts.length === 0 ? 'None set' : `${priceAlerts.length} set`}
                  </span>
                </span>
                <Link href="/watchlist" className={styles.alertLink}>
                  Open Watchlist
                </Link>
              </li>
            </ul>
            {pushMsg && <p className={styles.statusMsg}>{pushMsg}</p>}
          </div>
        </Card>

        {(scheduleRows.length > 0 || scheduleMsg) && (
          <Card title="Schedule">
            <p className={styles.alertNote}>
              New York time (ET), on market days only. Only notifications you turned on are listed.
            </p>
            <ul className={styles.alertList}>
              {scheduleRows.map((row) => (
                <li key={row.id} className={styles.alertRow}>
                  <span>
                    {row.label}
                    <span className={styles.alertNote}>{row.note}</span>
                  </span>
                  {row.id === 'low_cash' ? (
                    <span className={styles.scheduleControl}>
                      <PillSwitch
                        label="Time of the low-cash warning"
                        value={lowCashTime === null ? 'default' : 'custom'}
                        disabled={scheduleBusy}
                        onChange={(choice) =>
                          saveLowCashTime(choice === 'default' ? null : defaultLowCashTime)
                        }
                        options={DEFAULT_CUSTOM}
                      />
                      {lowCashTime === null ? (
                        <span className={styles.scheduleTime}>{clockText(defaultLowCashTime)}</span>
                      ) : (
                        <select
                          className={styles.scheduleSelect}
                          aria-label="Your time for the low-cash warning"
                          value={lowCashTime}
                          disabled={scheduleBusy}
                          onChange={(event) => saveLowCashTime(Number(event.target.value))}
                        >
                          {LOW_CASH_TIMES.map((minute) => (
                            <option key={minute} value={minute}>
                              {clockText(minute)}
                            </option>
                          ))}
                        </select>
                      )}
                    </span>
                  ) : (
                    <span className={styles.scheduleTime}>{row.time}</span>
                  )}
                </li>
              ))}
            </ul>
            {scheduleMsg && (
              <p className={styles.statusMsg} role="status">
                {scheduleMsg}
              </p>
            )}
          </Card>
        )}

      </div>

      <div
        className={styles.grid}
        role="tabpanel"
        id="settings-panel-brokerages"
        aria-labelledby="settings-tab-brokerages"
        hidden={tab !== 'brokerages'}
      >
        <Card
          title="Brokerage connections"
          actions={
            <Link href="/accounts">
              <Button variant="secondary" size="sm">
                Manage accounts
              </Button>
            </Link>
          }
        >
          {loadingNote ? (
            <p className={styles.muted}>{loadingNote}</p>
          ) : connections.length === 0 ? (
            <EmptyState
              title="No brokerages connected"
              description="Visit Accounts to link Wealthsimple or Questrade via SnapTrade."
            />
          ) : (
            <div className={styles.historyList}>
              {sortByBrokerage(connections).map((c) => (
                <BrokerageConnectionRow key={c.id} connection={c} fxRate={fxRate} />
              ))}
            </div>
          )}
        </Card>
        <Card
          title="Import history"
          actions={
            <Link href="/accounts?action=csv">
              <Button variant="secondary" size="sm">
                Import statement
              </Button>
            </Link>
          }
        >
          {loadingNote ? (
            <p className={styles.muted}>{loadingNote}</p>
          ) : importHistory.length === 0 ? (
            <EmptyState
              title="No imports recorded"
              description="Statements and CRA documents you import appear here."
            />
          ) : (
            <div className={styles.historyList}>
              {importHistory.slice(0, historyShown).map((item) => (
                <div key={item.id} className={styles.historyRow}>
                  <div>
                    <strong>{item.title}</strong>
                    <div className={styles.muted}>
                      {item.detail} · {formatShortDate(item.createdAt)}
                    </div>
                  </div>
                  <div className={styles.historyStatus}>
                    <span className={`${styles.muted} ${styles.historyResult}`}>{item.result}</span>
                    <Badge tone={item.status === 'completed' ? 'emerald' : 'amber'}>
                      {item.status}
                    </Badge>
                  </div>
                </div>
              ))}
              {importHistory.length > historyShown && (
                <div className={styles.showMoreRow}>
                  <Button
                    variant="secondary"
                    size="sm"
                    pill
                    onClick={() => setHistoryShown((n) => n + HISTORY_PAGE)}
                  >
                    Show more ({importHistory.length - historyShown} left)
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      </div>

      <div
        className={styles.grid}
        role="tabpanel"
        id="settings-panel-security"
        aria-labelledby="settings-tab-security"
        hidden={tab !== 'security'}
      >
        <Card title="Password & security">
          <form className={styles.form} onSubmit={handleUpdatePassword}>
            <label className={styles.field}>
              <span className={styles.label}>New password (min 8 chars)</span>
              <PasswordInput
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter new password"
                minLength={8}
                required
                autoComplete="new-password"
              />
            </label>

            <label className={styles.field}>
              <span className={styles.label}>Confirm new password</span>
              <PasswordInput
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter new password"
                minLength={8}
                required
                autoComplete="new-password"
              />
            </label>

            {passwordMsg && <p className={styles.statusMsg}>{passwordMsg}</p>}
            {passwordError && <p className={styles.errorMsg}>{passwordError}</p>}

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <Button variant="solid" type="submit" disabled={passwordBusy}>
                {passwordBusy ? 'Updating…' : 'Update password'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={passwordBusy || !user?.email}
                onClick={handleSendPasswordReset}
              >
                Send reset email
              </Button>
            </div>
          </form>
        </Card>

        <Card title="Spouse privacy">
          <div className={styles.form}>
            <div className={styles.field}>
              <span className={styles.label}>Show my personal financial info to my spouse</span>
              <div className={styles.segmented} role="group" aria-label="Show my personal financial info to my spouse">
                {[
                  [true, 'Show'],
                  [false, 'Hide'],
                ].map(([value, label]) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={shareFinancesWithSpouse === value}
                    disabled={spouseShareBusy}
                    className={`${styles.segBtn} ${shareFinancesWithSpouse === value ? styles.segBtnActive : ''}`}
                    onClick={() => changeSpouseShare(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <p className={styles.muted}>
                {shareFinancesWithSpouse
                  ? 'With your spouse linked for taxes, their Tax page shows your total income, net income and estimated refund.'
                  : 'Your spouse’s Tax page won’t show your income or refund. Your net income is still used, without being shown, for their spouse amount and the child benefit.'}
              </p>
              {spouseShareMsg && <p className={styles.statusMsg}>{spouseShareMsg}</p>}
            </div>
          </div>
        </Card>

        <Card title="Touch ID / Face ID lock">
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

        {user?.id && <DeleteAccountCard />}
      </div>
    </div>
  );
}
