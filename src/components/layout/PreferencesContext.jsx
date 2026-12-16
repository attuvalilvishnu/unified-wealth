'use client';

import { createContext, useContext, useEffect, useState } from 'react';
import { hydrateRoomOverridesFromServer } from '@/lib/portfolio/contributionLimits';

const PreferencesContext = createContext({
  displayCurrency: 'CAD',
  setDisplayCurrency: () => {},
  theme: 'dark',
  setTheme: () => {},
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

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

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

  return (
    <PreferencesContext.Provider
      value={{
        displayCurrency,
        setDisplayCurrency,
        theme,
        setTheme,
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
