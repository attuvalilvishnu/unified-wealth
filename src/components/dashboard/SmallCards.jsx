'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/common/Button';
import { Card } from '@/components/common/Card';
import { useBrokerageLabel, usePreferences } from '@/components/layout/PreferencesContext';
import { loadQuotes } from '@/components/watchlist/useWatchlistRows';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { cleanAccountLabel } from '@/lib/portfolio/accountLabel';
import { convertCurrency } from '@/lib/portfolio/calculator';
import { marketDayName, marketDayOf, quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { investedBySymbol } from '@/lib/portfolio/targetMix';
import {
  formatCurrency,
  formatPercent,
  formatShortDate,
  formatSymbol,
  HIDDEN_AMOUNT,
} from '@/utils/format';
import styles from './SmallCards.module.css';

const viewAll = (href, label = 'View all') => (
  <Link href={href}>
    <Button variant="secondary" size="sm" pill>
      {label}
    </Button>
  </Link>
);

function useMoney() {
  const { displayCurrency, hideBalances } = usePreferences();
  return (value, currency = displayCurrency) =>
    hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, currency);
}

/** Opens the Dashboard layout window from a card. */
export const OPEN_CUSTOMIZE = 'uw:open-customize';

/** The change since the first close `{ date, close }` there is, oldest first, with that year; null without two. */
export function allTimeChange(history = []) {
  const closes = history.filter((point) => Number(point?.close) > 0 && point.date);
  if (closes.length < 2) return null;
  const first = closes[0];
  const last = closes.at(-1);
  return {
    pct: ((Number(last.close) - Number(first.close)) / Number(first.close)) * 100,
    since: String(first.date).slice(0, 4),
  };
}

/** What a stock gained since it was bought, over all its holdings; null when a cost is unknown. */
export function gainSinceBought(held = []) {
  if (held.length === 0 || held.some((holding) => !holding.costBasisReliable)) return null;
  const gain = held.reduce((sum, holding) => sum + Number(holding.unrealizedGainDisplay || 0), 0);
  const value = held.reduce((sum, holding) => sum + Number(holding.marketValueDisplay || 0), 0);
  const cost = value - gain;
  return cost > 0 ? { gain, pct: (gain / cost) * 100 } : null;
}

/** One stock or ETF with its live price; without one picked, the largest holding. */
export function StockPriceCard({ symbol, change = 'today', holdings = [], isSample = false }) {
  const money = useMoney();
  const generic = usePreferences().user?.hasPortfolio === false;
  const largest = [...holdings]
    .filter((holding) => quoteSymbolOf(holding))
    .sort((a, b) => Number(b.marketValueDisplay || 0) - Number(a.marketValueDisplay || 0))[0];
  const shown = symbol || (largest && quoteSymbolOf(largest));
  const showToday = change !== 'all';
  const showAll = change !== 'today';
  const held = holdings.filter((holding) => quoteSymbolOf(holding) === shown);
  const sinceBought = gainSinceBought(held);
  // Not held, or held at an unknown cost: since its first price instead.
  const needsHistory = Boolean(shown) && showAll && !sinceBought && !isSample;
  const [histories, setHistories] = useState({});
  useEffect(() => {
    if (!needsHistory || shown in histories) return undefined;
    let active = true;
    fetch(`/api/instruments/${encodeURIComponent(shown)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => active && setHistories((before) => ({ ...before, [shown]: allTimeChange(data?.history) })))
      .catch(() => active && setHistories((before) => ({ ...before, [shown]: null })));
    return () => {
      active = false;
    };
  }, [needsHistory, shown, histories]);
  const allTime = needsHistory ? histories[shown] : null;
  const [quotes, setQuotes] = useState({});
  const marketRefresh = useMarketRefresh();
  useEffect(() => {
    if (!shown || isSample) return undefined;
    let active = true;
    loadQuotes([shown])
      .then((loaded) => active && setQuotes((before) => ({ ...before, ...loaded })))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [shown, isSample, marketRefresh]);

  if (!shown) {
    return (
      <Card
        title="Stock price"
        actions={
          <Button
            variant="secondary"
            size="sm"
            pill
            onClick={() => window.dispatchEvent(new Event(OPEN_CUSTOMIZE))}
          >
            Pick one
          </Button>
        }
      >
        <p className={styles.empty}>No stock or ETF picked for this card yet.</p>
      </Card>
    );
  }
  const quote = quotes[shown];
  const price = Number(quote?.price || held[0]?.currentPrice) || null;
  const currency = quote?.currency || held[0]?.currency || 'CAD';
  const dayPct = Number.isFinite(quote?.dayChangePct) ? quote.dayChangePct : null;
  const quantity = held.reduce((sum, holding) => sum + Number(holding.quantity || 0), 0);
  const value = held.reduce((sum, holding) => sum + Number(holding.marketValueDisplay || 0), 0);
  const name = held[0]?.securityName || quote?.name || '';
  return (
    <Card
      title={formatSymbol(shown)}
      subtitle={name}
      actions={viewAll(`/positions/${encodeURIComponent(held[0]?.ticker || shown)}`, 'Open')}
    >
      <div className={styles.big}>
        <span className={`${styles.amount} tabular-nums`}>
          {price ? formatCurrency(price, currency) : '—'}
        </span>
        {price && <span className={styles.unit}>{currency}</span>}
      </div>
      {showToday && dayPct !== null && (
        <p className={`${styles.line} tabular-nums`}>
          <span className={dayPct < 0 ? styles.down : styles.up}>
            {formatPercent(dayPct, { signed: true })}
          </span>{' '}
          {quote?.marketTime ? marketDayName(marketDayOf(quote.marketTime)) : 'today'}
        </p>
      )}
      {showAll && sinceBought && (
        <p className={`${styles.line} tabular-nums`}>
          <span className={sinceBought.pct < 0 ? styles.down : styles.up}>
            {formatPercent(sinceBought.pct, { signed: true })}
          </span>{' '}
          since you bought · {money(sinceBought.gain)}
        </p>
      )}
      {showAll && !sinceBought && allTime && (
        <p className={`${styles.line} tabular-nums`}>
          <span className={allTime.pct < 0 ? styles.down : styles.up}>
            {formatPercent(allTime.pct, { signed: true })}
          </span>{' '}
          since {allTime.since}
        </p>
      )}
      {/* Without a portfolio, nothing is in it to say so. */}
      {(held.length > 0 || !generic) && (
        <p className={`${styles.line} ${styles.muted} tabular-nums`}>
          {held.length > 0
            ? `You hold ${Number(quantity.toFixed(4))} · ${money(value)}`
            : 'Not in your portfolio'}
        </p>
      )}
    </Card>
  );
}

const SHOWN_TARGETS = 5;

/** Each holding of the target mix: now against the target, investments only. */
export function TargetProgressCard({ holdings = [] }) {
  const { targetMix } = usePreferences();
  const rows = useMemo(() => {
    const values = investedBySymbol(holdings);
    const invested = Array.from(values.values()).reduce((sum, value) => sum + value, 0);
    return targetMix.map(({ symbol, pct }) => ({
      symbol,
      target: pct,
      now: invested > 0 ? ((values.get(symbol) || 0) / invested) * 100 : 0,
    }));
  }, [holdings, targetMix]);

  if (rows.length === 0) {
    return (
      <Card title="Target mix" actions={viewAll('/portfolio', 'Set one')}>
        <p className={styles.empty}>No target mix yet. Set one on the Portfolio page.</p>
      </Card>
    );
  }
  // How far the investments are from the target, half the sum of the gaps.
  const off = rows.reduce((sum, row) => sum + Math.abs(row.now - row.target), 0) / 2;
  return (
    <Card
      title="Target mix"
      subtitle={`${formatPercent(Math.max(0, 100 - off), { decimals: 0 })} on target`}
      actions={viewAll('/portfolio')}
    >
      <ul className={styles.targets} aria-label="Target mix">
        {rows.slice(0, SHOWN_TARGETS).map((row) => (
          <li key={row.symbol}>
            <span className={styles.targetSymbol}>{row.symbol}</span>
            <span
              className={styles.bar}
              role="img"
              aria-label={`${row.symbol}: ${row.now.toFixed(1)}% now, target ${row.target}%`}
            >
              <span className={styles.fill} style={{ width: `${Math.min(100, row.now)}%` }} />
              <span className={styles.marker} style={{ left: `${Math.min(100, row.target)}%` }} />
            </span>
            <span className={`${styles.targetPct} tabular-nums`}>
              {row.now.toFixed(0)}% <small>/ {row.target}%</small>
            </span>
          </li>
        ))}
      </ul>
      {rows.length > SHOWN_TARGETS && (
        <p className={`${styles.line} ${styles.muted}`}>
          And {rows.length - SHOWN_TARGETS} more on the Portfolio page
        </p>
      )}
    </Card>
  );
}

/** The next dividends expected, from the payouts of the past year. */
export function NextDividendCard({ dividends }) {
  const money = useMoney();
  const today = new Date().toISOString().slice(0, 10);
  const next = [
    ...(dividends?.upcomingThisMonth?.items || []),
    ...(dividends?.upcomingNextMonth?.items || []),
  ]
    .filter((item) => item.status !== 'Received' && item.estimatedDate >= today)
    .sort((a, b) => a.estimatedDate.localeCompare(b.estimatedDate));
  const [first, ...rest] = next;
  return (
    <Card title="Next dividend" actions={viewAll('/dividends')}>
      {!first ? (
        <p className={styles.empty}>No payouts expected in the next two months.</p>
      ) : (
        <>
          <div className={styles.big}>
            <span className={styles.amount}>{formatSymbol(first.symbol)}</span>
            <span className={`${styles.unit} tabular-nums`}>
              ~{money(first.estimatedAmount, dividends.currency)}
            </span>
          </div>
          <p className={`${styles.line} ${styles.muted}`}>
            Around {formatShortDate(first.estimatedDate)}
          </p>
          {rest.length > 0 && (
            <ul className={styles.rows} aria-label="After that">
              {rest.slice(0, 2).map((item) => (
                <li key={`${item.symbol}-${item.estimatedDate}`} className="tabular-nums">
                  <span>{formatSymbol(item.symbol)}</span>
                  <span className={styles.muted}>{formatShortDate(item.estimatedDate)}</span>
                  <span>~{money(item.estimatedAmount, dividends.currency)}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Card>
  );
}

const SHOWN_CASH = 3;

/** Cash not invested: in one account, or in all of them with the largest amounts. */
export function CashCard({ accounts = [], account = 'all', fxRate }) {
  const { displayCurrency } = usePreferences();
  const brokerageLabel = useBrokerageLabel();
  const money = useMoney();
  const picked = account === 'all' ? null : accounts.find((item) => item.id === account);
  if (picked) {
    return (
      <Card
        title={`Cash · ${cleanAccountLabel(picked)}`}
        actions={viewAll(`/accounts/${encodeURIComponent(picked.id)}`, 'Open')}
      >
        <div className={styles.big}>
          <span className={`${styles.amount} tabular-nums`}>
            {money(Number(picked.cashBalance || 0), picked.currency)}
          </span>
          <span className={styles.unit}>{picked.currency || 'CAD'}</span>
        </div>
        <p className={`${styles.line} ${styles.muted}`}>Not invested yet</p>
      </Card>
    );
  }
  const withCash = accounts
    .map((item) => ({
      ...item,
      cash: convertCurrency(
        Number(item.cashBalance || 0),
        item.currency || 'CAD',
        displayCurrency,
        fxRate?.rate || null
      ),
    }))
    .filter((item) => item.cash > 0)
    .sort((a, b) => b.cash - a.cash);
  const total = withCash.reduce((sum, item) => sum + item.cash, 0);
  return (
    <Card title="Cash" actions={viewAll('/accounts')}>
      <div className={styles.big}>
        <span className={`${styles.amount} tabular-nums`}>{money(total)}</span>
        <span className={styles.unit}>{displayCurrency}</span>
      </div>
      <p className={`${styles.line} ${styles.muted}`}>
        {withCash.length === 0
          ? 'No cash in your accounts'
          : `In ${withCash.length} ${withCash.length === 1 ? 'account' : 'accounts'}`}
      </p>
      {withCash.length > 1 && (
        <ul className={styles.rows} aria-label="Cash by account">
          {withCash.slice(0, SHOWN_CASH).map((item) => (
            <li key={item.id} className="tabular-nums">
              <span>{cleanAccountLabel(item)}</span>
              <span className={styles.muted}>{brokerageLabel(item.brokerageName)}</span>
              <span>{money(item.cash)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
