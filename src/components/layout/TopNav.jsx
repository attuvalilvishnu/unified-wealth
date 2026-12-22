'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  AlertTriangle,
  ArrowLeftRight,
  Bell,
  Briefcase,
  Calculator,
  ChevronDown,
  Coins,
  Eye,
  EyeOff,
  FlaskConical,
  ShieldCheck,
  LayoutDashboard,
  Link2,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  PieChart,
  Receipt,
  RefreshCw,
  Scale,
  Search,
  Settings,
  Star,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { AiIcon } from '@/components/assistant/AiIcon';
import { clearStoredActivity } from '@/components/auth/IdleLogoutGuard';
import {
  isNotificationUnread,
  loadLocalReadState,
  mergeReadStates,
  saveLocalReadState,
  shortNotificationId,
} from '@/lib/notifications/readState';
import { PLAN_ALERT_ID, WEALTHSIMPLE_PLANS } from '@/lib/portfolio/wealthsimplePlan';
import { usePreferences } from './PreferencesContext';
import { ProfilePicture } from './ProfilePicture';
import { SymbolSearchModal } from './SymbolSearchModal';
import styles from './TopNav.module.css';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/portfolio', label: 'Portfolio', icon: PieChart },
  { href: '/analyse', label: 'Analyse', icon: Scale },
  { href: '/positions', label: 'Positions', icon: Briefcase },
  { href: '/watchlist', label: 'Watchlist', icon: Star },
  { href: '/dividends', label: 'Dividends', icon: Coins },
  { href: '/accounts', label: 'Accounts', icon: Wallet },
  { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/calculator', label: 'Calculator', icon: Calculator },
  { href: '/tax', label: 'Tax', icon: Receipt },
  { href: '/community', label: 'Community', icon: Users },
  { href: '/settings', label: 'Settings', icon: Settings },
];

// Private pages: shown only when the server says this user is the admin.
const ADMIN_ITEMS = [
  { href: '/admin', label: 'Admin', icon: ShieldCheck },
  { href: '/paper-trading', label: 'Paper trading', icon: FlaskConical },
];

// The phone's bottom bar, in this order.
const MOBILE_BOTTOM_HREFS = [
  '/dashboard',
  '/portfolio',
  '/accounts',
  '/dividends',
  '/transactions',
];

const PRIMARY_DESKTOP_HREFS = new Set([
  '/dashboard',
  '/portfolio',
  '/positions',
  '/dividends',
  '/accounts',
  '/transactions',
  '/community',
]);

// A member with no portfolio yet sees only the pages that work without one.
const GENERIC_HREFS = new Set([
  '/dashboard',
  '/analyse',
  '/watchlist',
  '/calculator',
  '/tax',
  '/community',
  '/settings',
]);
const GENERIC_PRIMARY_HREFS = new Set([
  '/dashboard',
  '/analyse',
  '/watchlist',
  '/calculator',
  '/tax',
  '/community',
]);
const GENERIC_BOTTOM_HREFS = ['/dashboard', '/analyse', '/watchlist', '/tax', '/community'];

function saveReadState(read) {
  fetch('/api/notifications', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(read),
    keepalive: true,
  }).catch(() => {});
}

function formatNotifTime(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const diffMs = Date.now() - date.getTime();
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
}

function NotifCategoryIcon({ category }) {
  if (category === 'message') return <MessageSquare size={14} />;
  if (category === 'alert') return <AlertTriangle size={14} />;
  if (category === 'dividend') return <Coins size={14} />;
  if (category === 'sync') return <RefreshCw size={14} />;
  if (category === 'import') return <Upload size={14} />;
  return <ArrowLeftRight size={14} />;
}

function triggerNavTap() {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(10);
  }
}

export function TopNav({ unreadMessageCount: initialUnreadMessages = 0, onQuickSearch }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    displayCurrency,
    setDisplayCurrency,
    hideBalances,
    toggleHideBalances,
    wealthsimplePlan,
    user,
    userLoading,
  } = usePreferences();
  const generic = user?.hasPortfolio === false;
  const memberItems = generic ? NAV_ITEMS.filter((item) => GENERIC_HREFS.has(item.href)) : NAV_ITEMS;
  const navItems = user?.isAdmin ? [...memberItems, ...ADMIN_ITEMS] : memberItems;
  const primaryHrefs = generic ? GENERIC_PRIMARY_HREFS : PRIMARY_DESKTOP_HREFS;
  const bottomHrefs = generic ? GENERIC_BOTTOM_HREFS : MOBILE_BOTTOM_HREFS;
  // Linking a brokerage is by the admin's OK; without a signed-in member it works as before.
  const [brokerAccess, setBrokerAccess] = useState(user?.brokerAccess || 'allowed');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifItems, setNotifItems] = useState([]);
  const [notifLoading, setNotifLoading] = useState(false);
  const [notifLoaded, setNotifLoaded] = useState(false);
  const [readState, setReadState] = useState(loadLocalReadState);
  // The Community page knows what was read since this page was sent.
  const [liveUnreadMessages, setLiveUnreadMessages] = useState(null);
  const unreadMessageCount = liveUnreadMessages ?? initialUnreadMessages;
  const moreWrapRef = useRef(null);
  const notifWrapRef = useRef(null);
  const profileWrapRef = useRef(null);
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState('');

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setProfileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const onCount = (event) => setLiveUnreadMessages(event.detail);
    window.addEventListener('uw:unread-messages', onCount);
    return () => window.removeEventListener('uw:unread-messages', onCount);
  }, []);

  useEffect(() => {
    if (!moreMenuOpen) return undefined;
    const onDocClick = (e) => {
      if (moreWrapRef.current && !moreWrapRef.current.contains(e.target)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [moreMenuOpen]);

  // Tapping or clicking anywhere outside closes the profile menu
  useEffect(() => {
    if (!profileMenuOpen) return undefined;
    const onDocDown = (e) => {
      if (profileWrapRef.current && !profileWrapRef.current.contains(e.target)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onDocDown);
    return () => document.removeEventListener('pointerdown', onDocDown);
  }, [profileMenuOpen]);

  // Asks the admin to allow linking a brokerage
  const askForBrokerAccess = async () => {
    setConnectError('');
    setConnecting(true);
    try {
      const res = await fetch('/api/broker-access', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send your request.');
      setBrokerAccess(data.access || 'requested');
    } catch (err) {
      setConnectError(err.message || 'Could not send your request.');
    } finally {
      setConnecting(false);
    }
  };

  // Takes back a request the admin has not answered
  const withdrawBrokerRequest = async () => {
    setConnectError('');
    setConnecting(true);
    try {
      const res = await fetch('/api/broker-access', { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not take the request back.');
      setBrokerAccess(data.access || 'none');
    } catch (err) {
      setConnectError(err.message || 'Could not take the request back.');
    } finally {
      setConnecting(false);
    }
  };

  // Opens SnapTrade to link a brokerage, read-only
  const handleConnectBrokerage = async () => {
    if (brokerAccess !== 'allowed') {
      await askForBrokerAccess();
      return;
    }
    setConnectError('');
    setConnecting(true);
    try {
      const res = await fetch('/api/snaptrade/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.redirectURI) throw new Error(data.error || 'Could not open the connection.');
      window.location.assign(data.redirectURI);
    } catch (err) {
      setConnectError(err.message || 'Could not open the connection.');
      setConnecting(false);
    }
  };

  useEffect(() => {
    if (!notifOpen) return;
    const onDocClick = (e) => {
      if (notifWrapRef.current && !notifWrapRef.current.contains(e.target)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [notifOpen]);

  const applyNotifications = (data) => {
    const items = Array.isArray(data.items) ? data.items : [];
    setNotifItems(items);
    setNotifLoaded(true);
    // Sample data has no login to keep this with.
    if (!data.read) return;
    const local = loadLocalReadState();
    const merged = mergeReadStates(data.read, local);
    setReadState(merged);
    saveLocalReadState(merged);
    // Read here before it was saved with the login, or while offline.
    if (items.some((item) => isNotificationUnread(item, data.read) && !isNotificationUnread(item, merged))) {
      saveReadState(local);
    }
  };

  useEffect(() => {
    let cancelled = false;
    fetch('/api/notifications')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) applyNotifications(data);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const loadNotifications = async () => {
    setNotifLoading(true);
    try {
      const res = await fetch('/api/notifications');
      if (res.ok) applyNotifications(await res.json());
    } catch {
      // Ignore transient errors
    } finally {
      setNotifLoading(false);
      setNotifLoaded(true);
    }
  };

  const toggleNotifMenu = () => {
    const next = !notifOpen;
    setNotifOpen(next);
    setProfileMenuOpen(false);
    if (next) {
      loadNotifications();
    }
  };

  const markRead = (change) => {
    // Starts from what is stored, as another tab may have marked more since.
    const next = mergeReadStates(mergeReadStates(loadLocalReadState(), readState), change);
    setReadState(next);
    saveLocalReadState(next);
    if (user?.id) saveReadState(next);
  };

  const markAllRead = () => {
    const times = notifItems
      .map((item) => new Date(item.timestamp || 0).getTime())
      .filter(Number.isFinite);
    markRead({
      seenAt: Math.max(Date.now(), ...times),
      ids: notifItems.map((item) => item.id).filter(Boolean).map(shortNotificationId),
    });
    setNotifOpen(false);
  };

  const markItemRead = (item) => {
    if (item?.id) markRead({ seenAt: 0, ids: [item.id] });
  };

  const isItemUnread = (item) => isNotificationUnread(item, readState);

  const visibleNotifItems = notifItems.filter(
    (item) => isItemUnread(item) && !(item.id === PLAN_ALERT_ID && wealthsimplePlan)
  );

  // Counts only what the list shows. A number sent with the page can't know what was read here.
  const unreadCount = visibleNotifItems.length;

  const planLabel = WEALTHSIMPLE_PLANS[wealthsimplePlan?.plan]?.label;
  const displayName =
    user?.displayName || user?.email?.split('@')[0] || 'Personal Portfolio';
  const initials = displayName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('') || 'UW';

  const handleLogout = async () => {
    setProfileMenuOpen(false);
    setDrawerOpen(false);
    clearStoredActivity();
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } finally {
      window.location.href = '/login';
    }
  };

  return (
    <>
      <header className={styles.header}>
        <div className={styles.inner}>
          <div className={styles.brandGroup}>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.mobileMenuBtn}`}
              onClick={() => setDrawerOpen(true)}
              aria-label="Open navigation menu"
              aria-expanded={drawerOpen}
            >
              <Menu size={18} />
            </button>

            <Link href="/dashboard" className={styles.logoLink} aria-label="UnifiedWealth">
              <span className={styles.logoMark} aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                  <path
                    d="M4 16L9.5 10.5L13.5 14.5L20 7"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M15 7H20V12"
                    stroke="currentColor"
                    strokeWidth="2.4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </span>
              <span className={styles.logoText}>UnifiedWealth</span>
            </Link>

            <nav aria-label="Primary">
              <ul className={styles.navList}>
                {memberItems.filter((item) => primaryHrefs.has(item.href)).map((item) => {
                  const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={`${styles.navLink} ${active ? styles.navLinkActive : ''}`}
                        onClick={triggerNavTap}
                      >
                        <span>{item.label}</span>
                        {item.href === '/community' && unreadMessageCount > 0 && (
                          <span className={`${styles.navUnreadBadge} tabular-nums`}>
                            {unreadMessageCount > 9 ? '9+' : unreadMessageCount}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
                <li className={styles.moreWrap} ref={moreWrapRef}>
                  {(() => {
                    const moreItems = navItems.filter(
                      (item) => !primaryHrefs.has(item.href)
                    );
                    const moreActive = moreItems.some(
                      (item) => pathname === item.href || pathname?.startsWith(`${item.href}/`)
                    );
                    return (
                      <>
                        <button
                          type="button"
                          className={`${styles.navLink} ${styles.moreBtn} ${
                            moreActive ? styles.navLinkActive : ''
                          }`}
                          aria-expanded={moreMenuOpen}
                          aria-haspopup="menu"
                          onClick={() => {
                            setMoreMenuOpen((v) => !v);
                            setProfileMenuOpen(false);
                            setNotifOpen(false);
                          }}
                        >
                          <span>More</span>
                          <ChevronDown size={13} />
                        </button>
                        {moreMenuOpen && (
                          <div className={styles.moreMenu} role="menu" aria-label="More pages">
                            {moreItems.map((item) => {
                              const Icon = item.icon;
                              const active =
                                pathname === item.href || pathname?.startsWith(`${item.href}/`);
                              return (
                                <Link
                                  key={item.href}
                                  href={item.href}
                                  role="menuitem"
                                  className={`${styles.moreItem} ${
                                    active ? styles.moreItemActive : ''
                                  }`}
                                  onClick={() => {
                                    triggerNavTap();
                                    setMoreMenuOpen(false);
                                  }}
                                >
                                  <Icon size={15} />
                                  <span>{item.label}</span>
                                </Link>
                              );
                            })}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </li>
              </ul>
            </nav>
          </div>

          <div className={styles.utilities}>
            <button
              type="button"
              className={`${styles.iconBtn} ${styles.mobileAiBtn}`}
              onClick={() => window.dispatchEvent(new CustomEvent('uw:open-ai-assistant'))}
              aria-label="Open AI Portfolio Assistant"
              title="Ask AI"
            >
              <AiIcon size={18} />
            </button>

            <button
              type="button"
              className={`${styles.iconBtn} ${styles.searchTrigger}`}
              onClick={() => {
                if (onQuickSearch) onQuickSearch();
                else setSearchOpen(true);
              }}
              aria-label="Search symbols"
              title="Search symbols (⌘K)"
            >
              <Search size={16} />
            </button>

            <button
              type="button"
              className={styles.iconBtn}
              onClick={toggleHideBalances}
              aria-label={hideBalances ? 'Show balances' : 'Hide balances'}
              title={hideBalances ? 'Show balances' : 'Hide balances'}
            >
              {hideBalances ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>

            <Link
              href="/community"
              className={`${styles.iconBtn} ${styles.messagesBtn}`}
              aria-label={
                unreadMessageCount > 0 ? `Messages, ${unreadMessageCount} unread` : 'Messages'
              }
              title="Messages"
              onClick={triggerNavTap}
            >
              <MessageSquare size={16} aria-hidden="true" />
              {unreadMessageCount > 0 && (
                <span className={styles.notifBadge}>
                  {unreadMessageCount > 9 ? '9+' : unreadMessageCount}
                </span>
              )}
            </Link>

            <div className={styles.menuWrap} ref={notifWrapRef}>
              <button
                type="button"
                className={styles.iconBtn}
                onClick={toggleNotifMenu}
                aria-label="Notifications and recent updates"
                aria-expanded={notifOpen}
                aria-haspopup="menu"
                title="Notifications & updates"
              >
                <Bell size={16} />
                {unreadCount > 0 && (
                  <span className={styles.notifBadge}>
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div
                  className={styles.notifDropdown}
                  role="region"
                  aria-label="Notifications"
                >
                  <div className={styles.notifHeader}>
                    <span className={styles.notifTitle}>Recent updates</span>
                    {notifItems.length > 0 &&
                      (unreadCount > 0 ? (
                        <button
                          type="button"
                          className={styles.notifClearBtn}
                          onClick={markAllRead}
                        >
                          Mark all read
                        </button>
                      ) : (
                        <span className={styles.notifItemTime}>All caught up</span>
                      ))}
                  </div>

                  <div className={styles.notifList}>
                    {notifLoading && !notifLoaded ? (
                      <div className={styles.notifLoading} role="status" aria-label="Loading updates">
                        <Loader2 size={18} className={styles.spinIcon} />
                        <span>Loading updates…</span>
                      </div>
                    ) : visibleNotifItems.length === 0 ? (
                      <div className={styles.notifEmpty}>
                        {notifItems.length === 0
                          ? 'No recent updates yet.'
                          : 'All caught up — no unread updates.'}
                      </div>
                    ) : (
                      visibleNotifItems.map((item) => (
                        <Link
                          key={item.id}
                          href={item.href || '/accounts'}
                          className={`${styles.notifItem} ${styles.notifItemUnread}`}
                          onClick={() => {
                            markItemRead(item);
                            setNotifOpen(false);
                          }}
                        >
                          <span
                            className={`${styles.notifItemIcon} ${
                              item.category === 'alert'
                                ? styles.notifItemIconAlert
                                : item.category === 'dividend'
                                  ? styles.notifItemIconDividend
                                  : ''
                            }`}
                          >
                            <NotifCategoryIcon category={item.category} />
                          </span>
                          <div className={styles.notifItemBody}>
                            <span className={styles.notifItemTitle}>
                              <span className={styles.notifUnreadDot} />
                              <span>{item.title}</span>
                            </span>
                            {item.detail && (
                              <span className={styles.notifItemDetail}>{item.detail}</span>
                            )}
                            {item.timestamp && (
                              <span className={styles.notifItemTime}>
                                {formatNotifTime(item.timestamp)}
                              </span>
                            )}
                          </div>
                        </Link>
                      ))
                    )}
                  </div>

                  <div className={styles.notifFooter}>
                    <Link
                      href="/transactions"
                      className={styles.notifFooterLink}
                      onClick={() => setNotifOpen(false)}
                    >
                      View all activity →
                    </Link>
                    <Link
                      href="/accounts"
                      className={styles.notifFooterLink}
                      onClick={() => setNotifOpen(false)}
                    >
                      Sync status
                    </Link>
                  </div>
                </div>
              )}
            </div>

            <div className={styles.menuWrap} ref={profileWrapRef}>
              <button
                type="button"
                className={styles.profileBtn}
                aria-label={userLoading ? 'Loading profile' : undefined}
                onClick={() => setProfileMenuOpen((open) => !open)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
              >
                {/* The name is unknown until the session loads, so show no initials yet. */}
                <ProfilePicture src={user?.pictureUrl} initials={userLoading ? '' : initials} />
                <span className={styles.profileMeta}>
                  <span className={styles.profileName}>{userLoading ? '\u00a0' : displayName}</span>
                  <span className={styles.profileSub}>{userLoading ? '\u00a0' : `${displayCurrency} View${planLabel ? ` · ${planLabel}` : ''}`}</span>
                </span>
                <ChevronDown size={14} className={styles.profileMeta} />
              </button>

              {profileMenuOpen && (
                <div className={styles.dropdown} role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.dropdownItem}
                    onClick={() => {
                      setDisplayCurrency(displayCurrency === 'CAD' ? 'USD' : 'CAD');
                      setProfileMenuOpen(false);
                    }}
                  >
                    <span>Display currency</span>
                    <strong>{displayCurrency === 'CAD' ? 'Switch to USD' : 'Switch to CAD'}</strong>
                  </button>
                  {planLabel && (
                    <Link
                      href="/settings#wealthsimple-plan"
                      role="menuitem"
                      className={styles.dropdownItem}
                      onClick={() => setProfileMenuOpen(false)}
                    >
                      <span>Wealthsimple plan</span>
                      <strong>{planLabel}</strong>
                    </Link>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className={styles.dropdownItem}
                    onClick={handleConnectBrokerage}
                    disabled={connecting || brokerAccess === 'requested'}
                  >
                    <span>
                      {brokerAccess === 'allowed'
                        ? connecting
                          ? 'Opening…'
                          : 'Connect a brokerage'
                        : brokerAccess === 'requested'
                          ? 'Broker access asked for'
                          : connecting
                            ? 'Asking…'
                            : 'Ask for broker access'}
                    </span>
                    <Link2 size={14} aria-hidden="true" />
                  </button>
                  {generic && (
                    <Link
                      href="/accounts?action=csv"
                      role="menuitem"
                      className={styles.dropdownItem}
                      onClick={() => setProfileMenuOpen(false)}
                    >
                      <span>Import a brokerage statement</span>
                      <Upload size={14} aria-hidden="true" />
                    </Link>
                  )}
                  {brokerAccess === 'requested' && (
                    <>
                      <p className={styles.dropdownNote}>Waiting for the admin. Once approved, you can connect here.</p>
                      <button
                        type="button"
                        role="menuitem"
                        className={styles.dropdownItem}
                        onClick={withdrawBrokerRequest}
                        disabled={connecting}
                      >
                        <span>{connecting ? 'Withdrawing…' : 'Withdraw request'}</span>
                        <X size={14} aria-hidden="true" />
                      </button>
                    </>
                  )}
                  {brokerAccess === 'declined' && (
                    <p className={styles.dropdownNote}>Not approved yet. You can ask again.</p>
                  )}
                  {connectError && (
                    <p className={styles.dropdownError} role="alert">
                      {connectError}
                    </p>
                  )}
                  <Link
                    href="/settings"
                    role="menuitem"
                    className={styles.dropdownItem}
                    onClick={() => setProfileMenuOpen(false)}
                  >
                    <span>Settings</span>
                    <Settings size={14} aria-hidden="true" />
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className={`${styles.dropdownItem} ${styles.dropdownDanger}`}
                    onClick={handleLogout}
                  >
                    <span>Log out</span>
                    <LogOut size={14} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {drawerOpen && (
        <div
          className={styles.drawerBackdrop}
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <aside className={styles.drawer} aria-label="Mobile navigation">
            <div className={styles.drawerPages}>
              <div className={styles.drawerHeader}>
                <span className={styles.logoLink}>UnifiedWealth</span>
                <button
                  type="button"
                  className={styles.iconBtn}
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation menu"
                >
                  <X size={16} />
                </button>
              </div>

              <ul className={styles.drawerNav}>
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={`${styles.drawerLink} ${
                          active ? styles.drawerLinkActive : ''
                        }`}
                        onClick={() => {
                          triggerNavTap();
                          setDrawerOpen(false);
                        }}
                      >
                        <Icon size={18} />
                        <span>{item.label}</span>
                        {item.href === '/community' && unreadMessageCount > 0 && (
                          <span
                            className={`${styles.navUnreadBadge} tabular-nums`}
                            style={{ marginLeft: 'auto' }}
                          >
                            {unreadMessageCount > 9 ? '9+' : unreadMessageCount}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className={styles.drawerFooter}>
              <button
                type="button"
                className={styles.dropdownItem}
                onClick={() => setDisplayCurrency(displayCurrency === 'CAD' ? 'USD' : 'CAD')}
              >
                <span>Currency view</span>
                <strong>{displayCurrency}</strong>
              </button>
              <button
                type="button"
                className={`${styles.dropdownItem} ${styles.dropdownDanger}`}
                onClick={handleLogout}
              >
                <span>Log out</span>
                <LogOut size={15} />
              </button>
            </div>
          </aside>
        </div>
      )}
      <SymbolSearchModal open={searchOpen} onClose={() => setSearchOpen(false)} />

      <nav className={styles.mobileBottomNav} aria-label="Mobile quick navigation">
        {bottomHrefs.map((href) => {
          const item = NAV_ITEMS.find((i) => i.href === href);
          const Icon = item.icon;
          const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
          const mobileLabel =
            item.href === '/dashboard'
              ? 'Home'
              : item.href === '/transactions'
                ? 'Activity'
                : item.label;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`${styles.mobileBottomLink} ${
                active ? styles.mobileBottomLinkActive : ''
              }`}
              onClick={triggerNavTap}
            >
              <Icon size={18} />
              <span>{mobileLabel}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
