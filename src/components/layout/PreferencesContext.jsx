'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { normalizePlan, ratesKeyOf, WEALTHSIMPLE_PLANS } from '@/lib/portfolio/wealthsimplePlan';
import {
  DEFAULT_LAYOUT,
  LAYOUT_COOKIE,
  layoutInUse,
  readDashboards,
} from '@/lib/portfolio/dashboardLayout';
import { hydrateRoomOverridesFromServer } from '@/lib/portfolio/contributionLimits';
import { labelBrokerage, normalizeBrokerageLabels } from '@/lib/portfolio/brokerageLabels';
import { DEFAULT_LOW_CASH_TIME } from '@/lib/push/alertSchedule';

const HIDE_BALANCES_KEY = 'uw_hide_balances';

const BUILT_IN_RATES = { plans: WEALTHSIMPLE_PLANS, live: false };

const PreferencesContext = createContext({
  displayCurrency: 'CAD',
  setDisplayCurrency: () => {},
  theme: 'dark',
  setTheme: () => {},
  hideBalances: false,
  setHideBalances: () => {},
  toggleHideBalances: () => {},
  wealthsimpleRates: BUILT_IN_RATES,
  wealthsimplePlan: null,
  setWealthsimplePlan: async () => {},
  marketAlerts: false,
  setMarketAlerts: async () => {},
  pushOff: [],
  setPushAlert: async () => {},
  lowCashTime: null,
  defaultLowCashTime: DEFAULT_LOW_CASH_TIME,
  setDefaultLowCashTime: () => {},
  setLowCashTime: async () => {},
  priceAlerts: [],
  addPriceAlerts: async () => {},
  removePriceAlerts: async () => {},
  watchlist: [],
  setWatched: async () => {},
  dashboardLayout: DEFAULT_LAYOUT,
  dashboards: { layouts: [], fallback: 'default' },
  dashboardChoice: 'default',
  chooseDashboardLayout: () => {},
  saveDashboards: async () => {},
  targetMix: [],
  setTargetMix: async () => {},
  brokerageLabels: {},
  setBrokerageLabels: async () => {},
  brokerageLabel: (name) => name,
  showAiButton: false,
  setShowAiButton: async () => {},
  saveProfile: async () => {},
  deletionRequestedAt: null,
  setDeletionRequestedAt: () => {},
  user: null,
  userLoading: false,
});

async function sendJson(url, method, body) {
  const res = await fetch(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Unable to save your choice.');
  return data;
}

export function PreferencesProvider({
  initialCurrency = 'CAD',
  initialTheme = 'dark',
  initialUser = null,
  wealthsimpleRates = BUILT_IN_RATES,
  userLoading = false,
  children,
}) {
  const [displayCurrency, setDisplayCurrencyState] = useState(
    initialCurrency === 'USD' ? 'USD' : 'CAD'
  );
  const [favoriteAccounts, setFavoriteAccountsState] = useState(
    Array.isArray(initialUser?.favoriteAccounts) ? initialUser.favoriteAccounts : []
  );
  const [wealthsimplePlan, setWealthsimplePlanState] = useState(() =>
    normalizePlan(initialUser?.wealthsimplePlan)
  );
  const [marketAlerts, setMarketAlertsState] = useState(
    initialUser?.marketAlerts === true
  );
  const [pushOff, setPushOffState] = useState(initialUser?.pushOff || []);
  // Null follows the default the admin sets.
  const [lowCashTime, setLowCashTimeState] = useState(initialUser?.lowCashTime ?? null);
  // Changed on the Admin page; kept here so Settings shows the new one without a reload.
  const [defaultLowCashTime, setDefaultLowCashTime] = useState(
    initialUser?.defaultLowCashTime ?? DEFAULT_LOW_CASH_TIME
  );
  const [priceAlerts, setPriceAlertsState] = useState(initialUser?.priceAlerts || []);
  const [watchlist, setWatchlistState] = useState(initialUser?.watchlist || []);
  // The user's layouts, kept with the login; which one this device shows, kept on the device.
  const [dashboards, setDashboardsState] = useState(() => readDashboards(initialUser?.dashboard));
  const [deviceChoice, setDeviceChoice] = useState(initialUser?.dashboardChoice || null);
  const dashboardChoice = layoutInUse(dashboards, deviceChoice).isMine
    ? deviceChoice ?? dashboards.fallback
    : 'default';
  const dashboardLayout = layoutInUse(dashboards, deviceChoice);
  const [targetMix, setTargetMixState] = useState(initialUser?.targetMix || []);
  const [brokerageLabels, setBrokerageLabelsState] = useState(initialUser?.brokerageLabels || {});
  const [showAiButton, setShowAiButtonState] = useState(initialUser?.showAiButton === true);
  // Kept here so Settings still shows the request after it is closed and opened again.
  const [deletionRequestedAt, setDeletionRequestedAt] = useState(
    initialUser?.deletionRequestedAt || null
  );
  const [theme, setThemeState] = useState(initialTheme === 'light' ? 'light' : 'dark');
  const [hideBalances, setHideBalancesState] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.resolve().then(() => {
      if (!active) return;
      try {
        if (window.localStorage.getItem(HIDE_BALANCES_KEY) === 'true') {
          setHideBalancesState(true);
        }
      } catch {
        // Ignore storage access errors
      }
    });
    const onStorage = (e) => {
      if (e.key === HIDE_BALANCES_KEY) {
        setHideBalancesState(e.newValue === 'true');
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      active = false;
      window.removeEventListener('storage', onStorage);
    };
  }, []);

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

  const setFavoriteAccounts = async (nextIds) => {
    if (!Array.isArray(nextIds)) return;

    const normalized = Array.from(
      new Set(nextIds.filter((id) => typeof id === 'string').map((id) => id.trim()))
    ).filter(Boolean);

    if (!initialUser?.id || typeof fetch !== 'function') {
      setFavoriteAccountsState(normalized);
      return;
    }

    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ favoriteAccounts: normalized }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to save favorite accounts.');
      }

      setFavoriteAccountsState(
        Array.isArray(data.profile?.favorite_accounts)
          ? data.profile.favorite_accounts
          : normalized
      );
    } catch (err) {
      throw err;
    }
  };

  // What was saved since the page was sent, so that nothing has to load again.
  const [savedProfile, setSavedProfile] = useState(null);
  const user = initialUser && savedProfile ? { ...initialUser, ...savedProfile } : initialUser;
  /** Saves the profile, display and sharing choices of Settings. Throws when they are not saved. */
  const saveProfile = async (profile) => {
    await sendJson('/api/profile', 'PATCH', profile);
    setSavedProfile(profile);
  };

  /** `plan` is a key of WEALTHSIMPLE_PLANS, or null to clear it. Throws when it is not saved. */
  const setWealthsimplePlan = async (plan) => {
    if (!initialUser?.id) {
      setWealthsimplePlanState(normalizePlan({ plan, setOn: new Date().toISOString() }));
      return;
    }
    const res = await fetch('/api/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wealthsimplePlan: plan }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Unable to save your plan.');
    setWealthsimplePlanState(normalizePlan(data.wealthsimplePlan));
  };

  /** Whether the AI button floats over every page. Throws when it is not saved. */
  const setShowAiButton = async (show) => {
    if (initialUser?.id) {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ showAiButton: show }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to save your choice.');
    }
    setShowAiButtonState(show);
  };

  /** Whether to send a notification when the market opens and closes. */
  const setMarketAlerts = async (on) => {
    if (initialUser?.id) {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ marketAlerts: on }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Unable to save your choice.');
    }
    setMarketAlertsState(on);
  };

  /** Turns one of ALERT_KINDS on or off. Throws when it is not saved. */
  const setPushAlert = async (kind, on) => {
    const data = await sendJson('/api/profile', 'PATCH', { pushAlert: { kind, on } });
    setPushOffState(data.pushOff);
  };

  /** When the low-cash warning goes out, in minutes after midnight in New York, or null for the
   * default. Throws when it is not saved. */
  const setLowCashTime = async (minute) => {
    const data = await sendJson('/api/profile', 'PATCH', { lowCashTime: minute });
    setLowCashTimeState(data.lowCashTime);
  };

  /** Asks for a notification for each of `alerts`, [{ price, pct }]. Throws when it is not saved. */
  const addPriceAlerts = async ({ symbol, currency, alerts }) => {
    const data = await sendJson('/api/price-alerts', 'POST', { symbol, currency, alerts });
    setPriceAlertsState(data.priceAlerts);
    setWatchlistState(data.watchlist);
  };

  /** Removes one alert by `{ id }`, or all of an investment by `{ symbol }`. */
  const removePriceAlerts = async (which) => {
    const data = await sendJson('/api/price-alerts', 'DELETE', which);
    setPriceAlertsState(data.priceAlerts);
    setWatchlistState(data.watchlist);
  };

  /** Puts a symbol on the watchlist, or takes it off with its price alerts. Throws when it is not saved. */
  const setWatched = async (symbol, on) => {
    if (!initialUser?.id) {
      setWatchlistState((all) => [...all.filter((item) => item !== symbol), ...(on ? [symbol] : [])]);
      return;
    }
    const data = await sendJson('/api/profile', 'PATCH', { watch: { symbol, on } });
    setWatchlistState(data.watchlist);
    setPriceAlertsState(data.priceAlerts);
  };

  /** Picks the layout this device shows: 'default' or a layout's id. Kept on the device. */
  const chooseDashboardLayout = (choice) => {
    setDeviceChoice(choice);
    document.cookie = `${LAYOUT_COOKIE}=${encodeURIComponent(choice)}; path=/; max-age=31536000; samesite=lax`;
  };

  // What the server has, and the saves on their way, one after the other.
  const savedDashboards = useRef(dashboards);
  const dashboardSaves = useRef(Promise.resolve());
  /**
   * Saves all the layouts ({ layouts, fallback }). Shown right away; when it cannot be saved it
   * goes back to what was saved, and this throws.
   */
  const saveDashboards = (next) => {
    setDashboardsState(next);
    if (!initialUser?.id) return Promise.resolve();
    const save = dashboardSaves.current.then(async () => {
      try {
        await sendJson('/api/profile', 'PATCH', { dashboard: next });
        savedDashboards.current = next;
      } catch (err) {
        // Unless something else was saved meanwhile.
        setDashboardsState((now) => (now === next ? savedDashboards.current : now));
        throw err;
      }
    });
    dashboardSaves.current = save.catch(() => {});
    return save;
  };

  /** The mix to aim for, [{ symbol, pct }]; empty for none. Throws when it is not saved. */
  const setTargetMix = async (mix) => {
    if (!initialUser?.id) {
      setTargetMixState(mix);
      return;
    }
    const data = await sendJson('/api/profile', 'PATCH', { targetMix: mix });
    setTargetMixState(data.targetMix);
  };

  /** The member's own names for their brokerages, { realName: name }. Throws when not saved. */
  const setBrokerageLabels = async (labels) => {
    const cleaned = normalizeBrokerageLabels(labels);
    if (!initialUser?.id) {
      setBrokerageLabelsState(cleaned);
      return;
    }
    const data = await sendJson('/api/profile', 'PATCH', { brokerageLabels: cleaned });
    setBrokerageLabelsState(data.brokerageLabels);
  };
  // The name to show for a brokerage; filters and the like keep the real name.
  const brokerageLabel = useCallback(
    (name) => labelBrokerage(brokerageLabels, name),
    [brokerageLabels]
  );

  // When Wealthsimple changes the rates, save the plan again: the new rates then count from
  // today, rather than after the next payments.
  const resavedRates = useRef(null);
  useEffect(() => {
    if (!initialUser?.id || !wealthsimplePlan || !wealthsimpleRates.live) return;
    const ratesKey = ratesKeyOf(wealthsimplePlan.plan, wealthsimpleRates.plans);
    if (wealthsimplePlan.ratesKey === ratesKey || resavedRates.current === ratesKey) return;
    resavedRates.current = ratesKey;
    setWealthsimplePlan(wealthsimplePlan.plan).catch(() => {});
  });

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
    try {
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(HIDE_BALANCES_KEY, bool ? 'true' : 'false');
      }
    } catch {
      // Ignore storage access errors
    }
  };

  const toggleHideBalances = () => {
    setHideBalancesState((prev) => {
      const next = !prev;
      try {
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(HIDE_BALANCES_KEY, next ? 'true' : 'false');
        }
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  };

  return (
    <PreferencesContext.Provider
      value={{
        displayCurrency,
        setDisplayCurrency,
        favoriteAccounts,
        setFavoriteAccounts,
        theme,
        setTheme,
        hideBalances,
        setHideBalances,
        toggleHideBalances,
        wealthsimpleRates,
        wealthsimplePlan,
        setWealthsimplePlan,
        marketAlerts,
        setMarketAlerts,
        pushOff,
        setPushAlert,
        lowCashTime,
        setLowCashTime,
        defaultLowCashTime,
        setDefaultLowCashTime,
        priceAlerts,
        addPriceAlerts,
        removePriceAlerts,
        watchlist,
        setWatched,
        dashboardLayout,
        dashboards,
        dashboardChoice,
        chooseDashboardLayout,
        saveDashboards,
        targetMix,
        setTargetMix,
        brokerageLabels,
        setBrokerageLabels,
        brokerageLabel,
        showAiButton,
        setShowAiButton,
        saveProfile,
        deletionRequestedAt,
        setDeletionRequestedAt,
        user,
        userLoading,
      }}
    >
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences() {
  return useContext(PreferencesContext);
}

/** The name to show for a brokerage: the member's own, or the real one. */
export function useBrokerageLabel() {
  return useContext(PreferencesContext).brokerageLabel;
}
