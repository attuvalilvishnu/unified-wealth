'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  ArrowLeftRight,
  Bell,
  Briefcase,
  Calculator,
  ChevronDown,
  Coins,
  LayoutDashboard,
  LogOut,
  Menu,
  PieChart,
  Scale,
  Search,
  Settings,
  Wallet,
  X,
} from 'lucide-react';
import { clearStoredActivity } from '@/components/auth/IdleLogoutGuard';
import { usePreferences } from './PreferencesContext';
import { SymbolSearchModal } from './SymbolSearchModal';
import styles from './TopNav.module.css';

const NAV_ITEMS = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/portfolio', label: 'Portfolio', icon: PieChart },
  { href: '/analyse', label: 'Analyse', icon: Scale },
  { href: '/holdings', label: 'Holdings', icon: Briefcase },
  { href: '/dividends', label: 'Dividends', icon: Coins },
  { href: '/accounts', label: 'Accounts', icon: Wallet },
  { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
  { href: '/calculator', label: 'Calculator', icon: Calculator },
  { href: '/settings', label: 'Settings', icon: Settings },
];

export function TopNav({ alertCount = 0, onQuickSearch }) {
  const pathname = usePathname();
  const router = useRouter();
  const { displayCurrency, setDisplayCurrency, user } = usePreferences();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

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
      window.location.assign('/login');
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

            <Link href="/dashboard" className={styles.logoLink}>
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
              <span>UnifiedWealth</span>
            </Link>

            <nav aria-label="Primary">
              <ul className={styles.navList}>
                {NAV_ITEMS.map((item) => {
                  const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={`${styles.navLink} ${active ? styles.navLinkActive : ''}`}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
          </div>

          <div className={styles.utilities}>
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

            <Link
              href="/accounts"
              className={styles.iconBtn}
              aria-label="Account sync status"
              title="Account sync status"
            >
              <Bell size={16} />
              {alertCount > 0 && <span className={styles.notifBadge}>{alertCount}</span>}
            </Link>

            <div className={styles.menuWrap}>
              <button
                type="button"
                className={styles.profileBtn}
                onClick={() => setProfileMenuOpen((open) => !open)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
              >
                <span className={styles.avatar}>{initials}</span>
                <span className={styles.profileMeta}>
                  <span className={styles.profileName}>{displayName}</span>
                  <span className={styles.profileSub}>{displayCurrency} View</span>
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
                    <span>Display Currency</span>
                    <strong>{displayCurrency === 'CAD' ? 'Switch to USD' : 'Switch to CAD'}</strong>
                  </button>
                  <Link
                    href="/settings"
                    role="menuitem"
                    className={styles.dropdownItem}
                    onClick={() => setProfileMenuOpen(false)}
                  >
                    <span>Settings</span>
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
            <div>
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
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = pathname === item.href || pathname?.startsWith(`${item.href}/`);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={`${styles.drawerLink} ${
                          active ? styles.drawerLinkActive : ''
                        }`}
                        onClick={() => setDrawerOpen(false)}
                      >
                        <Icon size={18} />
                        <span>{item.label}</span>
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
                <span>Currency View</span>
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
    </>
  );
}
