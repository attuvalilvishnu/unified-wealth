'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { hydrateRoomOverridesFromServer } from '@/lib/portfolio/contributionLimits';

const HIDE_BALANCES_KEY = 'uw_hide_balances';

const PreferencesContext = createContext({
  displayCurrency: 'CAD',
  setDisplayCurrency: () => {},
  theme: 'dark',
  setTheme: () => {},
  hideBalances: false,
  setHideBalances: () => {},
  toggleHideBalances: () => {},
  user: null,
});

export function PreferencesProvider({
  initialCurrency = 'CAD',
  initialTheme = 'dark',
  initialUser = null,
  children,
}) {
  const [displayCurrency, setDisplayCurrencyState] = useState(
    initialCurrency === 'USD' ? 'USD' : 'CAD'
  );
  const [theme, setThemeState] = useState(initialTheme === 'light' ? 'light' : 'dark');
  const [hideBalances, setHideBalancesState] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(HIDE_BALANCES_KEY) === 'true';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.setAttribute('data-hide-balances', hideBalances ? 'true' : 'false');
  }, [hideBalances]);

  useEffect(() => {
    if (!initialUser?.id) return;
    const { needsUpload } = hydrateRoomOverridesFromServer(initialUser.craRoomOverrides);
    if (needsUpload && typeof fetch === 'function') {
      fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ craRoomOverrides: needsUpload }),
      }).catch(() => {});
    }
  }, [initialUser?.id, initialUser?.craRoomOverrides]);

  const setDisplayCurrency = (nextCurrency) => {
    const normalized = nextCurrency === 'USD' ? 'USD' : 'CAD';
    setDisplayCurrencyState(normalized);
  };

  const setTheme = (nextTheme) => {
    const normalized = nextTheme === 'light' ? 'light' : 'dark';
    setThemeState(normalized);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', normalized);
    }
  };

  const setHideBalances = (next) => {
    const bool = Boolean(next);
    setHideBalancesState(bool);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(HIDE_BALANCES_KEY, bool ? 'true' : 'false');
    }
  };

  const toggleHideBalances = () => setHideBalances(!hideBalances);

  return (
    <PreferencesContext.Provider
      value={{
        displayCurrency,
        setDisplayCurrency,
        theme,
        setTheme,
        hideBalances,
        setHideBalances,
        toggleHideBalances,
        user: initialUser,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}
