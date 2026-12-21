'use client';

import { useEffect, useState } from 'react';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { marketDayName, marketDayOf, quoteSymbolOf } from '@/lib/portfolio/dayChange';

export async function loadQuotes(symbols) {
  const response = await fetch(
    `/api/instruments/quotes?symbols=${encodeURIComponent(symbols.join(','))}`
  );
  return (response.ok && (await response.json()).quotes) || {};
}

/** The watchlist from A to Z with live prices. Without one, a holding shows its last price. */
export function useWatchlistRows(holdings) {
  const { watchlist, priceAlerts } = usePreferences();
  const [quotes, setQuotes] = useState({});
  const marketRefresh = useMarketRefresh();

  const symbols = [...watchlist].sort();
  const symbolKey = symbols.join(',');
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
      href: `/positions/${encodeURIComponent(holding?.ticker || symbol)}`,
      price: Number(quote?.price || holding?.currentPrice) || null,
      name: holding?.securityName || quote?.name || '',
      currency: quote?.currency || holding?.currency || alerts[0]?.currency || 'CAD',
      dayPct: Number.isFinite(quote?.dayChangePct) ? quote.dayChangePct : null,
      day: quote?.marketTime ? marketDayName(marketDayOf(quote.marketTime)) : '',
    };
  });
}
