'use client';

import { useEffect, useState } from 'react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { cheaperTwin, twinSymbols } from '@/lib/market/fundTwins';
import { marketDayName, marketDayOf, quoteSymbolOf } from '@/lib/portfolio/dayChange';

export async function loadQuotes(symbols) {
  const response = await fetch(
    `/api/instruments/quotes?symbols=${encodeURIComponent(symbols.join(','))}`
  );
  return (response.ok && (await response.json()).quotes) || {};
}

/** What each security is (type, category, sector, MER), to group the list by. */
export async function loadProfiles(symbols) {
  const response = await fetch(
    `/api/instruments/profiles?symbols=${encodeURIComponent(symbols.join(','))}`
  );
  return (response.ok && (await response.json()).profiles) || {};
}

/**
 * The watchlist, the last added first, with live prices. Without one, a holding shows its last
 * price. With `withProfiles`, each row also says what it is: type, category and sector, and
 * `twin`, a fund that does the same job for less (see fundTwins).
 */
export function useWatchlistRows(holdings, { withProfiles = false } = {}) {
  const { watchlist, priceAlerts } = usePreferences();
  const [quotes, setQuotes] = useState({});
  const [profiles, setProfiles] = useState({});
  const marketRefresh = useMarketRefresh();

  // Saved in the order added
  const symbols = [...watchlist].reverse();
  const symbolKey = symbols.join(',');
  useEffect(() => {
    if (!withProfiles || !symbolKey) return undefined;
    let active = true;
    const list = symbolKey.split(',');
    // The twins too, for their fees
    loadProfiles([...new Set([...list, ...twinSymbols(list)])])
      .then((loaded) => {
        if (active) setProfiles((before) => ({ ...before, ...loaded }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [symbolKey, withProfiles]);
  useEffect(() => {
    if (!symbolKey) return undefined;
    let active = true;
    loadQuotes(symbolKey.split(','))
      .then((loaded) => {
        // One that did not load this time keeps the price it had.
        if (active) setQuotes((before) => ({ ...before, ...loaded }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [symbolKey, marketRefresh]);

  const held = new Map(holdings.map((holding) => [quoteSymbolOf(holding), holding]));
  return symbols.map((symbol) => {
    const quote = quotes[symbol];
    const holding = held.get(symbol);
    const alerts = priceAlerts.filter((alert) => alert.symbol === symbol);
    return {
      symbol,
      holding,
      alerts,
      profile: profiles[symbol] || null,
      twin: withProfiles
        ? cheaperTwin(symbol, (s) => profiles[s.toUpperCase()]?.merPct ?? null, {
            amount: holding?.marketValue,
          })
        : null,
      href: `/positions/${encodeURIComponent(holding?.ticker || symbol)}`,
      price: Number(quote?.price || holding?.currentPrice) || null,
      name: holding?.securityName || quote?.name || '',
      currency: quote?.currency || holding?.currency || alerts[0]?.currency || 'CAD',
      dayPct: Number.isFinite(quote?.dayChangePct) ? quote.dayChangePct : null,
      low52: quote?.fiftyTwoWeekLow ?? null,
      high52: quote?.fiftyTwoWeekHigh ?? null,
      day: quote?.marketTime ? marketDayName(marketDayOf(quote.marketTime)) : '',
    };
  });
}
