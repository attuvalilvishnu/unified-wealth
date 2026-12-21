'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Search, Star } from 'lucide-react';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { PageHeader } from '@/components/common/PageHeader';
import { PriceAlertButton, PriceAlertTags } from '@/components/holdings/PriceAlertButton';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { SymbolSearchModal } from '@/components/layout/SymbolSearchModal';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { marketDayName, marketDayOf, quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { nearestAlertPct } from '@/lib/portfolio/watchlist';
import { formatCurrency, formatPercent, formatSymbol } from '@/utils/format';
import { RemoveAlertsButton } from './RemoveAlertsButton';
import { RemoveFromWatchlist } from './RemoveFromWatchlist';
import styles from './WatchlistClient.module.css';

async function loadQuotes(symbols) {
  const response = await fetch(
    `/api/instruments/quotes?symbols=${encodeURIComponent(symbols.join(','))}`
  );
  return (response.ok && (await response.json()).quotes) || {};
}

/** The investments with a star, held or not, with their price alerts. */
export function WatchlistClient({ holdings }) {
  const { watchlist, setWatched, priceAlerts } = usePreferences();
  const [quotes, setQuotes] = useState({});
  const [isSearching, setIsSearching] = useState(false);
  const [status, setStatus] = useState(null);
  const marketRefresh = useMarketRefresh();

  const symbolKey = [...watchlist].sort().join(',');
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
  const rows = [...watchlist].sort().map((symbol) => {
    const quote = quotes[symbol];
    const holding = held.get(symbol);
    const alerts = priceAlerts.filter((alert) => alert.symbol === symbol);
    const price = Number(quote?.price || holding?.currentPrice) || null;
    return {
      symbol,
      holding,
      alerts,
      price,
      name: holding?.name || quote?.name || '',
      currency: quote?.currency || holding?.currency || alerts[0]?.currency || 'CAD',
      dayPct: Number.isFinite(quote?.dayChangePct) ? quote.dayChangePct : null,
      day: quote?.marketTime ? marketDayName(marketDayOf(quote.marketTime)) : '',
      alertPct: nearestAlertPct(alerts, price),
    };
  });

  const showError = (text) => setStatus(text ? { text, isError: true } : null);

  const add = async (item) => {
    const symbol = quoteSymbolOf(item) || item.ticker.toUpperCase();
    if (watchlist.includes(symbol)) {
      setStatus({ text: `${formatSymbol(symbol)} is already on your list.` });
      return;
    }
    setStatus({ text: `Adding ${formatSymbol(symbol)}…` });
    try {
      const quote = (await loadQuotes([symbol]))[symbol];
      if (!quote && !held.has(symbol)) {
        throw new Error(
          `No live price found for ${symbol}. Check the symbol, or add .TO for one listed in Toronto.`
        );
      }
      await setWatched(symbol, true);
      setStatus({ text: `${formatSymbol(symbol)} added.` });
    } catch (err) {
      setStatus({ text: err?.message || 'Could not save your watchlist.', isError: true });
    }
  };

  return (
    <div className={styles.page}>
      <PageHeader title="Watchlist" subtitle="Stocks and ETFs you follow, with their price alerts" />

      <div>
        <SymbolSearchModal
          inline
          open={isSearching}
          onClose={() => setIsSearching(false)}
          onSelect={add}
        />
        {!isSearching && (
          <button
            type="button"
            className={styles.search}
            onClick={() => {
              setStatus(null);
              setIsSearching(true);
            }}
          >
            <Search size={16} aria-hidden="true" />
            Add a stock or ETF
          </button>
        )}
        {status && !isSearching && (
          <p
            className={`${styles.status} ${status.isError ? styles.error : ''}`}
            role={status.isError ? 'alert' : 'status'}
          >
            {status.text}
          </p>
        )}
      </div>

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Star size={20} aria-hidden="true" />}
            title="Nothing here yet"
            description="Add a stock or ETF above, or tap the star beside any position."
          />
        </Card>
      ) : (
        <Card>
          <ul className={styles.list} aria-label="Watchlist">
            {rows.map((row) => (
              <li key={row.symbol} className={styles.row}>
                <Link
                  href={`/positions/${encodeURIComponent(row.holding?.ticker || row.symbol)}`}
                  className={styles.identity}
                >
                  <InstrumentLogo
                    symbol={row.holding?.ticker || row.symbol}
                    assetType={row.holding?.assetType}
                    securityName={row.name}
                    size={32}
                  />
                  <span className={styles.names}>
                    <span className={styles.symbol}>{formatSymbol(row.symbol)}</span>
                    <span className={styles.name}>{row.name}</span>
                  </span>
                </Link>
                <div className={`${styles.price} tabular-nums`}>
                  <span className={styles.now}>
                    {row.price ? formatCurrency(row.price, row.currency) : '—'}{' '}
                    <small>{row.price ? row.currency : ''}</small>
                  </span>
                  {row.dayPct !== null && (
                    <span className={styles.day}>
                      <span className={row.dayPct < 0 ? styles.down : styles.up}>
                        {formatPercent(row.dayPct, { signed: true })}
                      </span>{' '}
                      {row.day === 'Today' ? 'today' : row.day}
                    </span>
                  )}
                </div>
                <div className={styles.buttons}>
                  <RemoveAlertsButton symbol={row.symbol} onError={showError} />
                  {row.price && (
                    <PriceAlertButton
                      compact
                      symbol={row.symbol}
                      currency={row.currency}
                      price={row.price}
                    />
                  )}
                  <RemoveFromWatchlist
                    symbol={row.symbol}
                    onError={showError}
                  />
                </div>
                {row.alerts.length > 0 && (
                  <div className={styles.alerts}>
                    <PriceAlertTags alerts={row.alerts} price={row.price}>
                      {row.alertPct !== null && (
                        <span className={styles.away}>{row.alertPct.toFixed(1)}% away</span>
                      )}
                    </PriceAlertTags>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
