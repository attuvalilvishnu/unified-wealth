'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ChevronRight,
  Plus,
  RefreshCw,
  Settings2,
} from 'lucide-react';
import { MarketStatus } from '@/components/common/MarketStatus';
import { PageHeader } from '@/components/common/PageHeader';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { HoldingsIllustration, TransactionsIllustration } from '@/components/common/EmptyIllustrations';
import { AllocationDonutChart } from '@/components/charts/AllocationDonutChart';
import { ActivityFeed } from '@/components/common/ActivityFeed';
import { Badge } from '@/components/common/Badge';
import { Button } from '@/components/common/Button';
import {
  CompareBar,
  CompareButton,
  PickMark,
  pickProps,
  useCompareSelect,
} from '@/components/common/CompareSelect';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { PillSwitch } from '@/components/common/PillSwitch';
import { RelativeTime } from '@/components/common/RelativeTime';
import { Skeleton } from '@/components/common/Skeleton';
import { LoadingSpinner } from '@/components/common/PageSkeleton';
import { usePreferences, useBrokerageLabel } from '@/components/layout/PreferencesContext';
import {
  isWaitingForAccounts,
  sortByBrokerage,
  WAITING_FOR_ACCOUNTS_NOTE,
} from '@/lib/portfolio/brokerages';
import {
  cleanAccountLabel,
  formatAccountBrokerLabel,
} from '@/lib/portfolio/accountLabel';
import {
  buildPortfolioSummary,
  combineSameInvestment,
  computeEstimatedAccountReturns,
  computeInvestmentReturn,
  convertCurrency,
} from '@/lib/portfolio/calculator';
import {
  computeDayChange,
  cryptoDayChange,
  findDayChange,
  holdsCrypto,
  isMarketToday,
  marketDayName,
  quoteSymbolOf,
  withLivePrices,
} from '@/lib/portfolio/dayChange';
import {
  isGenericCard,
  kindOf,
  optionsOf,
  columnsOf,
  isPhoneHalf,
  rowColumns,
  toRows,
  visibleSections,
} from '@/lib/portfolio/dashboardLayout';
import { GetStartedCard } from './GetStartedCard';
import { isDividendTransaction } from '@/lib/portfolio/dividends';
import { useLiveTick } from '@/lib/hooks/useLiveTick';
import { useMarketRefresh } from '@/lib/hooks/useMarketRefresh';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { computeEstimatedHoldingReturn } from '@/lib/portfolio/holdingReturns';
import { documentedGain, planFundOf, statementRate } from '@/lib/portfolio/planAccounts';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import { useFundProfiles } from '@/lib/market/useFundProfiles';
import {
  formatCurrency,
  formatPercent,
  formatShortDate,
  formatSignedCurrency,
  formatSymbol,
  HIDDEN_AMOUNT,
} from '@/utils/format';
import { MissedBuysPrompt } from '@/components/recurring/MissedBuysPrompt';
import { ArrangeDashboard } from './ArrangeDashboard';
import { CustomizeDashboard } from './CustomizeDashboard';
import { CashCard, NextDividendCard, StockPriceCard, TargetProgressCard } from './SmallCards';
import { KpiGrid } from './KpiGrid';
import { ComingUpCard } from './ComingUpCard';
import { WatchlistCard } from '@/components/watchlist/WatchlistCard';
import { totalOwed } from '@/lib/portfolio/liabilities';
import { PortfolioValueChart } from './PortfolioValueChart';
import { EditFavoritesModal } from './modals/EditFavoritesModal';
import { hasMarketPrice, isMutualFund } from '@/lib/portfolio/planAccounts';
import styles from './DashboardClient.module.css';

function statusTone(status) {
  if (status === 'connected') return 'emerald';
  if (status === 'needs_reauth' || status === 'error') return 'red';
  if (status === 'manual') return 'blue';
  return 'neutral';
}

const NO_TRANSACTIONS = [];

/** Whether two sets of quotes have the same prices and day changes. */
function sameQuotes(a = {}, b = {}) {
  const keys = Object.keys(b);
  if (keys.length !== Object.keys(a).length) return false;
  return keys.every(
    (k) => a[k]?.price === b[k]?.price && a[k]?.dayChangePct === b[k]?.dayChangePct && a[k]?.marketTime === b[k]?.marketTime
  );
}

export function DashboardClient({
  accounts = [],
  holdings = [],
  // null while the history is still loading: what depends on it waits instead of showing a wrong figure.
  transactions: transactionsProp = [],
  snapshots = [],
  connections = [],
  fxRate,
  isSample = false,
  onSyncAll,
  syncing = false,
  syncMessage = '',
  syncWarnings = [],
}) {
  const brokerageLabel = useBrokerageLabel();
  const { hiddenBrokerages = [] } = usePreferences();
  const { 
    displayCurrency, 
    setDisplayCurrency, 
    hideBalances,
    favoriteAccounts,
    setFavoriteAccounts,
    dashboardLayout,
    watchlist,
    user,
    showMutualFunds,
  } = usePreferences();
  // A member with no portfolio yet: the cards that would be empty are left out
  const generic = user?.hasPortfolio === false && !isSample;
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  // Picking Top holdings to compare, as on Holdings and the watch list
  const compare = useCompareSelect();
  const compareMovers = useCompareSelect();
  // While the cards are dragged into another order on the page itself.
  const [arranging, setArranging] = useState(false);
  // The user's loans, taken off the net worth
  const [loans, setLoans] = useState([]);
  const loansIncluded = optionsOf(dashboardLayout, 'netWorth').liabilities === true;
  useEffect(() => {
    if (isSample || generic || !loansIncluded) return undefined;
    let alive = true;
    fetch('/api/liabilities')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (alive && Array.isArray(data?.liabilities)) setLoans(data.liabilities);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [isSample, generic, loansIncluded]);
  // Each card's settings from the layout: the user's in their own, else the default.
  const optionsFor = (id) => optionsOf(dashboardLayout, id);
  const transactionsLoading = transactionsProp === null;
  const transactions = transactionsProp ?? NO_TRANSACTIONS;

  // Prices: one request for every holding, every 5 minutes. Live prices (the admin, and members
  // the admin approved): every 10 seconds
  // while the market is open (and at any hour with crypto held), once a minute after two
  // failures. None while the page is hidden.
  const [quotes, setQuotes] = useState({ bySymbol: {} });
  const [quoteFailures, setQuoteFailures] = useState(0);
  const quoteSymbols = [...new Set(holdings.map(quoteSymbolOf).filter(Boolean))].sort().join(',');
  const livePrices = Boolean(user?.isAdmin || user?.livePrices);
  const liveTick = useLiveTick({
    crypto: holdsCrypto(holdings),
    slow: quoteFailures >= 2,
    enabled: livePrices,
  });
  const marketRefresh = useMarketRefresh();
  useEffect(() => {
    if (isSample || !quoteSymbols) return undefined;
    let active = true;
    fetch(`/api/instruments/quotes?symbols=${encodeURIComponent(quoteSymbols)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        // No price came back: counted, so the page asks less often until prices load again
        if (!data?.quotes || Object.keys(data.quotes).length === 0) {
          setQuoteFailures((n) => n + 1);
          return;
        }
        setQuoteFailures(0);
        // Drawn again only when a price or a day change moved
        setQuotes((before) => (sameQuotes(before.bySymbol, data.quotes) ? before : { bySymbol: data.quotes }));
      })
      .catch(() => active && setQuoteFailures((n) => n + 1));
    return () => {
      active = false;
    };
  }, [quoteSymbols, isSample, liveTick, marketRefresh]);
  // Net worth, the investments and the all-time gain at those prices
  const liveHoldings = useMemo(() => withLivePrices(holdings, quotes.bySymbol), [holdings, quotes]);

  const summary = useMemo(
    () =>
      buildPortfolioSummary({
        holdings: liveHoldings,
        accounts,
        snapshots,
        fxRate,
        displayCurrency,
      }),
    [liveHoldings, accounts, snapshots, fxRate, displayCurrency]
  );
  const dayChange = useMemo(
    () => computeDayChange({ holdings: summary.holdings, quotes: quotes.bySymbol }),
    [summary.holdings, quotes]
  );

  // Crypto on a day the market was closed (a weekend or a holiday): shown on its own line
  const cryptoChange = useMemo(
    () => cryptoDayChange({ holdings: summary.holdings, quotes: quotes.bySymbol, marketDay: dayChange?.day }),
    [summary.holdings, quotes, dayChange]
  );

  const dividendSummary = useMemo(
    () =>
      buildDividendAnalytics({
        transactions,
        holdings,
        fxRate,
        displayCurrency,
      }),
    [transactions, holdings, fxRate, displayCurrency]
  );

  const investmentReturn = useMemo(
    () => computeInvestmentReturn({ accounts, holdings, transactions, fxRate, displayCurrency }),
    [accounts, holdings, transactions, fxRate, displayCurrency]
  );

  const maskOrFormat = (val, curr = displayCurrency) => {
    if (hideBalances) return HIDDEN_AMOUNT;
    return formatCurrency(val, curr);
  };

  // Total return of each holding: price change, sales and dividends.
  const returnBySymbol = useMemo(() => {
    const positionsBySymbol = new Map();
    for (const h of summary.holdings) {
      const sym = formatSymbol(h.ticker);
      if (!sym || sym === '—') continue;
      const position = positionsBySymbol.get(sym) || {
        value: 0,
        costBasis: 0,
        hasReliableCostBasis: true,
      };
      position.value += Number(h.marketValueDisplay || 0);
      if (h.costBasisReliable && h.costTotalNative !== null) {
        const costBasisDisplay = convertCurrency(
          h.costTotalNative,
          h.currency,
          displayCurrency,
          fxRate?.rate || null
        );
        if (costBasisDisplay === null) {
          position.hasReliableCostBasis = false;
        } else {
          position.costBasis += costBasisDisplay;
        }
      } else {
        position.hasReliableCostBasis = false;
      }
      positionsBySymbol.set(sym, position);
    }

    const returns = new Map();
    for (const [symbol, position] of positionsBySymbol) {
      const returnEstimate = computeEstimatedHoldingReturn({
        ticker: symbol,
        transactions,
        currentValue: position.value,
        currentCostBasis: position.hasReliableCostBasis ? position.costBasis : null,
        currency: displayCurrency,
        usdToCadRate: fxRate?.rate || null,
      });
      if (returnEstimate !== null) returns.set(symbol, returnEstimate);
    }
    // A group plan's fund (added from its statements): the statement's own rate since the first
    // contribution, and its share of the plan's gain (estimated until every statement is in)
    for (const h of summary.holdings) {
      if (!planFundOf(h)) continue;
      const own = summary.holdings.filter((other) => other.accountId === h.accountId);
      const rate = statementRate(own);
      if (!rate) continue;
      const shown = documentedGain(own);
      const accountValue = own.reduce((sum, other) => sum + Number(other.marketValueDisplay || 0), 0);
      const share = accountValue > 0 ? Number(h.marketValueDisplay || 0) / accountValue : 0;
      const gainCad = shown?.estimate != null ? shown.estimate * share : null;
      returns.set(formatSymbol(h.ticker), {
        totalReturnPct: rate.pct,
        totalReturnValue: gainCad === null ? null : convertCurrency(gainCad, 'CAD', displayCurrency, fxRate?.rate || null),
        fromStatement: true,
      });
    }
    return returns;
  }, [summary.holdings, transactions, displayCurrency, fxRate]);

  // The period picked on the card, else the one set in the layout.
  const [moversPeriodPick, setMoversPeriod] = useState(null);
  const moversOptions = optionsFor('movers');
  const moversPeriod = moversPeriodPick ?? moversOptions.period;
  const moversToday = useMemo(() => {
    const bySymbol = new Map();
    for (const holding of summary.holdings) {
      const change = findDayChange(holding, quotes.bySymbol);
      if (change && change.day === dayChange?.day) bySymbol.set(formatSymbol(holding.ticker), change.pct);
    }
    return Array.from(bySymbol, ([symbol, pct]) => ({ symbol, pct }));
  }, [summary.holdings, quotes, dayChange]);
  // Until there are prices of the last market day, only the total return can be shown.
  const showsMoversToday = moversPeriod === 'today' && moversToday.length > 0;
  const topMovers = useMemo(() => {
    const all = showsMoversToday
      ? moversToday
      : Array.from(returnBySymbol, ([symbol, { totalReturnPct }]) => ({
          symbol,
          pct: totalReturnPct,
        })).filter((m) => hasMarketPrice(m.symbol)); // a group plan's funds have no market
    return {
      gainers: all
        .filter((m) => m.pct >= 0)
        .sort((a, b) => b.pct - a.pct)
        .slice(0, moversOptions.count),
      losers: all
        .filter((m) => m.pct < 0)
        .sort((a, b) => a.pct - b.pct)
        .slice(0, moversOptions.count),
    };
  }, [returnBySymbol, moversToday, showsMoversToday, moversOptions.count]);

  const allHoldings = useMemo(() => combineSameInvestment(summary.holdings), [summary.holdings]);
  // What each investment is worth in all accounts, to share its return out to one account.
  const valueBySymbol = useMemo(() => {
    const values = new Map();
    for (const item of allHoldings) values.set(formatSymbol(item.ticker), item.marketValueDisplay);
    return values;
  }, [allHoldings]);
  // The account a card is set to show, while it is still there; else all of them.
  const accountOf = (options) =>
    options.account && options.account !== 'all'
      ? accounts.find((account) => account.id === options.account) || null
      : null;
  const withAccount = (title, account) => (account ? `${title} · ${cleanAccountLabel(account)}` : title);

  const holdingsIn = (options) => {
    const account = accountOf(options);
    const inAccount = account
      ? combineSameInvestment(summary.holdings.filter((h) => h.accountId === account.id))
      : allHoldings;
    // Mutual funds (a group plan's) left out unless shown in Settings: they have no market price
    const combined = showMutualFunds ? inAccount : inAccount.filter((item) => !isMutualFund(item));
    const total = combined.reduce((sum, item) => sum + Number(item.marketValueDisplay || 0), 0);
    const sortValue = {
      value: (item) => item.marketValueDisplay,
      return: (item) => item.totalReturn?.totalReturnPct,
      today: (item) => item.dayChange?.pct,
    }[options.sort];
    const items = combined
      .map((item) => {
        const symbol = formatSymbol(item.ticker);
        const totalReturn = returnBySymbol.get(symbol) ?? null;
        const share = account && totalReturn ? item.marketValueDisplay / (valueBySymbol.get(symbol) || item.marketValueDisplay) : 1;
        return {
          ...item,
          weightPct: account ? (total > 0 ? (item.marketValueDisplay / total) * 100 : 0) : item.weightPct,
          dayChange: findDayChange(item, quotes.bySymbol),
          totalReturn:
            totalReturn && account
              ? { ...totalReturn, totalReturnValue: totalReturn.totalReturnValue * share }
              : totalReturn,
        };
      })
      // Without a figure to sort by, a holding goes last.
      .sort((a, b) => (sortValue(b) ?? -Infinity) - (sortValue(a) ?? -Infinity))
      .slice(0, options.count);
    return { account, items };
  };

  const transactionKinds = {
    all: () => true,
    trades: (tx) => /BUY|SELL|PURCHASE|DRIP/i.test(tx.transactionType || ''),
    dividends: isDividendTransaction,
    money: (tx) => /DEPOSIT|WITHDRAW|CONTRIBUTION/i.test(tx.transactionType || ''),
  };
  const netWorthOptions = optionsFor('netWorth');
  // What is owed (loans, in CAD) comes off the net worth, in the shown currency
  const owedCad = loansIncluded ? totalOwed(loans) : 0;
  const owedIn = (currency) =>
    currency === 'CAD' ? owedCad : summary.fxRate.rate ? owedCad / summary.fxRate.rate : null;
  const lessOwed = (total, currency) => {
    if (!(owedCad > 0) || total === null || total === undefined) return total;
    const owed = owedIn(currency);
    return owed === null ? null : total - owed;
  };
  // The amount sits above its own percentage, so it is clear which period it is for.
  const returnCell = (pct, amount) => {
    if (pct === null || pct === undefined) return <span className={styles.holdingSub}>—</span>;
    const tone = pct >= 0 ? styles.positive : styles.negative;
    return (
      <>
        {!hideBalances && (
          <span className={`${styles.holdingReturn} ${tone} tabular-nums`}>
            {formatSignedCurrency(amount, displayCurrency)}
          </span>
        )}
        <span className={`${styles.holdingPct} ${tone} tabular-nums`}>
          {formatPercent(pct, { signed: true, decimals: 1 })}
        </span>
      </>
    );
  };

  const activeAccountsWithReturn = useMemo(() => {
    const allProcessed = computeEstimatedAccountReturns({
      accounts,
      holdings,
      transactions,
      fxRate,
      displayCurrency,
    }).map((acct) => ({
      ...acct,
      shortLabel: cleanAccountLabel(acct),
    }));

    // Ranked by balance or return: the top ones of all of them.
    const { sort } = optionsOf(dashboardLayout, 'accounts');
    if (sort === 'return') {
      return allProcessed
        .filter((a) => a.returnPct !== null && a.returnPct !== undefined)
        .sort((a, b) => b.returnPct - a.returnPct)
        .slice(0, 8);
    }
    if (sort === 'balance') {
      return allProcessed
        .sort((a, b) => Number(b.totalBalance || 0) - Number(a.totalBalance || 0))
        .slice(0, 8);
    }

    if (favoriteAccounts && favoriteAccounts.length > 0) {
      return favoriteAccounts
        .map((id) => allProcessed.find((a) => a.id === id))
        .filter(Boolean);
    }

    return allProcessed
      .sort((a, b) => Number(b.totalBalance || 0) - Number(a.totalBalance || 0))
      .slice(0, 8);
  }, [accounts, holdings, transactions, favoriteAccounts, fxRate, displayCurrency, dashboardLayout]);

  // Each holding's sectors from live sources (the fund companies' files, else Yahoo)
  const fundProfiles = useFundProfiles((summary.holdings || []).map((h) => h.ticker));
  const sectorAllocation = useMemo(
    () => computePortfolioSectorBreakdown(summary.holdings, fundProfiles),
    [summary.holdings, fundProfiles]
  );

  const accountsWithCash = accounts.filter((a) => Number(a.cashBalance || 0) > 0).length;
  const hasFavorites = favoriteAccounts?.length > 0 && activeAccountsWithReturn.length > 0;
  const accountsHeading =
    activeAccountsWithReturn.length === accounts.length
      ? 'All accounts'
      : hasFavorites
        ? 'Favorite accounts'
        : 'Largest accounts';

  const otherCurrency = displayCurrency === 'CAD' ? 'USD' : 'CAD';
  const otherTotal = lessOwed(
    otherCurrency === 'USD' ? summary.totals.totalPortfolioUsd : summary.totals.totalPortfolioCad,
    otherCurrency,
  );
  const moverGroups = [
    { key: 'gainers', label: 'Up', items: topMovers.gainers },
    { key: 'losers', label: 'Down', items: topMovers.losers },
  ].filter((group) => group.items.length > 0);

  const allocationCard = (id) => {
    const options = optionsFor(id);
    const { view } = options;
    const account = accountOf(options);
    const own = account
      ? buildPortfolioSummary({
          holdings: holdings.filter((h) => h.accountId === account.id),
          accounts: [account],
          fxRate,
          displayCurrency,
        })
      : summary;
    return (
      <AllocationDonutChart
        key={`${id}-${view}`}
        title={withAccount('Asset allocation', account)}
        defaultDimension={view}
        byAssetClass={own.allocations.byAssetClass}
        byBrokerage={own.allocations.byBrokerage}
        byCurrency={own.allocations.byCurrency}
        bySector={account ? computePortfolioSectorBreakdown(own.holdings, fundProfiles) : sectorAllocation}
        currency={displayCurrency}
      />
    );
  };

  // The details are only worth their space when a connection needs the user.
  const showSyncCard =
    connections.length === 0 ||
    connections.some((c) => c.connectionStatus !== 'connected' && c.connectionStatus !== 'manual');

  // The card lists symbols as shown (XEQT); comparing needs each one's own ticker (XEQT.TO)
  const tickerOfSymbol = new Map(summary.holdings.map((h) => [formatSymbol(h.ticker), h.ticker]));
  const moverTicker = (symbol) => tickerOfSymbol.get(symbol) || symbol;
  const moverCount = moverGroups.reduce((n, group) => n + group.items.length, 0);
  const moversCard = moverGroups.length > 0 && (
    <Card
      title="Best and worst"
      subtitle={showsMoversToday ? 'Price change of each holding' : 'Total return on each holding'}
      actions={
        <span className={styles.holdingsActions}>
          {moverCount >= 2 && <CompareButton select={compareMovers} />}
          {moversToday.length > 0 && (
            <PillSwitch
              label="Period"
              value={moversPeriod}
              onChange={setMoversPeriod}
              options={[
                ['today', marketDayName(dayChange.day)],
                ['all', 'All time'],
              ]}
            />
          )}
        </span>
      }
    >
      {/* Today's opens on 1D; all time (since each was bought) has no chart, so the usual year */}
      <CompareBar select={compareMovers} period={showsMoversToday ? '1D' : '1Y'} />
      <div className={styles.movers}>
        {moverGroups.map((group) => (
          <ul key={group.key} className={styles.moverList} aria-label={group.label}>
            {group.items.map((m) => (
              <li key={m.symbol}>
                <Link
                  href={`/positions/${encodeURIComponent(m.symbol)}`}
                  className={styles.moverRow}
                  {...pickProps(compareMovers, moverTicker(m.symbol))}
                >
                  <span className={styles.moverName}>
                    <PickMark select={compareMovers} ticker={moverTicker(m.symbol)} />
                    {m.symbol}
                  </span>
                  <span
                    className={`${m.pct >= 0 ? styles.positive : styles.negative} tabular-nums`}
                  >
                    {formatPercent(m.pct, { signed: true, decimals: 1 })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ))}
      </div>
    </Card>
  );

  // A brokerage hidden in Settings is still in the values recorded before they were split
  const hiddenNote =
    hiddenBrokerages.length > 0 && snapshots.some((s) => !s.split)
      ? (() => {
          const from = snapshots.find((s) => s.split)?.snapshotDate;
          const names = hiddenBrokerages.map(brokerageLabel).join(', ');
          return from
            ? `Values before ${from} still include ${names}: they were not kept per brokerage then.`
            : `Past values still include ${names}: they were not kept per brokerage then.`;
        })()
      : null;
  const chartCard = (id) => (
    <>
      <PortfolioValueChart
        key={`${id}-${optionsFor(id).range}`}
        defaultRange={optionsFor(id).range}
        figures={optionsFor(id).figures}
        snapshots={snapshots}
        transactions={transactions}
        holdings={summary.holdings}
        fxRate={fxRate}
        currency={displayCurrency}
        isSample={isSample}
        liveQuotes={livePrices && !isSample ? quotes.bySymbol : null}
      />
      {hiddenNote && <p className={styles.hiddenNote}>{hiddenNote}</p>}
    </>
  );
  const kpisCard = (id) =>
    transactionsLoading ? (
      <LoadingSpinner />
    ) : (
      <KpiGrid
        show={optionsFor(id).stats}
        summary={summary}
        dividends={dividendSummary}
        accountsWithCash={accountsWithCash}
        investmentReturn={investmentReturn}
      />
    );

  const holdingsCard = (id) => {
    const { account, items } = holdingsIn(optionsFor(id));
    // One heading for the column, so a change from any other day is left out.
    const day =
      dayChange?.day ??
      items
        .map((item) => item.dayChange?.day)
        .filter(Boolean)
        .sort()
        .at(-1);
    // The columns the user picked, in their order; today's only once there is a day to show.
    const columns = columnsOf(id, optionsFor(id)).filter(
      (column) => column !== 'today' || day
    );
    return (
      <Card
        title={withAccount('Top holdings', account)}
        actions={
          <span className={styles.holdingsActions}>
            {items.length >= 2 && <CompareButton select={compare} />}
            <Link href="/portfolio#holdings">
              <Button variant="secondary" size="sm" pill>
                View all
              </Button>
            </Link>
          </span>
        }
      >
        {/* Opens on today's change, the figure this card leads with */}
        <CompareBar select={compare} period="1D" />
        {items.length === 0 ? (
          <EmptyState
            title="No holdings yet"
            illustration={<HoldingsIllustration />}
            description="Connect Wealthsimple or Questrade, upload a CSV, or add a manual holding."
          />
        ) : (
          <table className={styles.holdingsTable}>
            <thead>
              <tr>
                <th scope="col">Holding</th>
                {columns.map((column) => (
                  <th key={column} scope="col">
                    {column === 'today' ? marketDayName(day) : column === 'return' ? 'All time' : 'Value'}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.id}>
                  <th scope="row">
                    <div className={compare.selecting ? styles.pickCell : undefined}>
                    <PickMark select={compare} ticker={item.ticker} />
                    <div>
                    {hasMarketPrice(item.ticker) ? (
                      <Link
                        href={`/positions/${encodeURIComponent(item.ticker)}`}
                        className={styles.holdingLink}
                        title={item.securityName || item.ticker}
                        {...pickProps(compare, item.ticker)}
                      >
                        {formatSymbol(item.ticker)}
                      </Link>
                    ) : (
                      // A group plan's fund: valued from its statements, no market page
                      <span className={styles.holdingLink} title={item.securityName || item.ticker}>
                        {formatSymbol(item.ticker)}
                      </span>
                    )}
                    <span className={`${styles.holdingSub} tabular-nums`}>
                      {formatPercent(item.weightPct, { decimals: 1 })}
                      <span className={styles.ofTotal}>{account ? ' of account' : ' of total'}</span>
                    </span>
                    </div>
                    </div>
                  </th>
                  {columns.map((column) =>
                    column === 'today' ? (
                      <td key={column}>
                        {/* One whose market was closed that day shows its own last market
                            day's change, named */}
                        {item.dayChange
                          ? returnCell(
                              item.dayChange.pct,
                              item.marketValueDisplay -
                                item.marketValueDisplay / (1 + item.dayChange.pct / 100)
                            )
                          : returnCell(null)}
                        {item.dayChange && item.dayChange.day !== day && (
                          <span className={styles.holdingSub}>{marketDayName(item.dayChange.day)}</span>
                        )}
                      </td>
                    ) : column === 'return' ? (
                      <td key={column}>
                        {transactionsLoading ? (
                          <Skeleton width={56} />
                        ) : (
                          returnCell(item.totalReturn?.totalReturnPct, item.totalReturn?.totalReturnValue)
                        )}
                      </td>
                    ) : (
                      <td key={column} className={`${styles.holdingVal} tabular-nums`}>
                        {maskOrFormat(item.marketValueDisplay, displayCurrency)}
                      </td>
                    )
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    
    );
  };

  const transactionsCard = (id) => {
    const options = optionsFor(id);
    const account = accountOf(options);
    const shown = transactions
      .filter((tx) => !account || tx.accountId === account.id)
      .filter(transactionKinds[options.type]);
    // Largest: by amount, a US dollar one counted in Canadian dollars.
    const size = (tx) => Math.abs(Number(tx.totalAmount) || 0) * (tx.currency === 'USD' ? fxRate?.rate || 1 : 1);
    if (options.sort === 'largest') shown.sort((a, b) => size(b) - size(a));
    shown.splice(options.count);
    return (
      <Card
        title={withAccount('Recent transactions', account)}
        actions={
          <Link href="/transactions">
            <Button variant="secondary" size="sm" pill>
              View all
            </Button>
          </Link>
        }
      >
        {transactionsLoading ? (
          <LoadingSpinner />
        ) : shown.length === 0 ? (
          <EmptyState
            title={transactions.length === 0 ? 'No transactions yet' : 'None of these yet'}
            illustration={<TransactionsIllustration />}
            description={
              transactions.length === 0
                ? 'Sync a connected brokerage or import a Wealthsimple/Questrade activity CSV.'
                : 'Pick other ones in the Dashboard layout.'
            }
          />
        ) : (
          <ActivityFeed
            fxRate={fxRate}
            transactions={shown}
            accounts={accounts}
            hideBalances={hideBalances}
            showAccount
          />
        )}
      </Card>
    
    );
  };

  const sections = {
    netWorth: (
      <section className={styles.hero} aria-label="Net worth summary">
        <Link href="/accounts" className={styles.heroLabel}>
          <span>Net worth</span>
          <ChevronRight size={15} aria-hidden="true" />
        </Link>
        <div className={styles.heroRow}>
          <div className={styles.heroAmountRow}>
            <span className={`${styles.heroAmount} tabular-nums`}>
              {maskOrFormat(lessOwed(summary.totals.totalPortfolioDisplay, displayCurrency))}
            </span>
            <span className={styles.heroCurrency}>{displayCurrency}</span>
          </div>
        </div>
        {owedCad > 0 && owedIn(displayCurrency) !== null && (
          <p className={`${styles.heroMeta} tabular-nums`}>
            <Link href="/liabilities">
              {maskOrFormat(summary.totals.totalPortfolioDisplay)} you own −{' '}
              {maskOrFormat(owedIn(displayCurrency))} owed on{' '}
              {loans.length === 1 ? loans[0].name : `${loans.length} loans`}
            </Link>
          </p>
        )}
        {netWorthOptions.dayChange && dayChange && !hideBalances && (
          <p className={`${styles.dayChange} tabular-nums`}>
            <span className={dayChange.amount >= 0 ? styles.positive : styles.negative}>
              {formatSignedCurrency(dayChange.amount, displayCurrency)} (
              {formatPercent(dayChange.pct, { signed: true, decimals: 2 })})
            </span>{' '}
            {isMarketToday(dayChange.day) ? 'today' : `on ${marketDayName(dayChange.day)}`}
          </p>
        )}
        {netWorthOptions.dayChange && cryptoChange && !hideBalances && (
          <p className={`${styles.dayChange} tabular-nums`}>
            <span className={cryptoChange.amount >= 0 ? styles.positive : styles.negative}>
              {formatSignedCurrency(cryptoChange.amount, displayCurrency)} (
              {formatPercent(cryptoChange.pct, { signed: true, decimals: 2 })})
            </span>{' '}
            crypto {isMarketToday(cryptoChange.day) ? 'today' : `on ${marketDayName(cryptoChange.day)}`}
          </p>
        )}
        {netWorthOptions.allTimeReturn && investmentReturn.estimate && !hideBalances && (
          <p className={`${styles.dayChange} tabular-nums`}>
            <span
              className={
                investmentReturn.estimate.totalReturnValue >= 0 ? styles.positive : styles.negative
              }
            >
              {formatSignedCurrency(investmentReturn.estimate.totalReturnValue, displayCurrency)} (
              {formatPercent(investmentReturn.estimate.totalReturnPct, { signed: true, decimals: 2 })})
            </span>{' '}
            all time
            {investmentReturn.since ? ` since ${formatShortDate(investmentReturn.since)}` : ''}
          </p>
        )}
        {/* The other currency, and the rate, beside a CAD total only: in USD nothing says CAD */}
        {netWorthOptions.otherCurrency && displayCurrency === 'CAD' && (
          <p className={`${styles.heroMeta} tabular-nums`}>
            {otherTotal !== null && `${maskOrFormat(otherTotal, otherCurrency)} ${otherCurrency} · `}
            {summary.fxRate.rate
              ? `1 USD = ${summary.fxRate.rate.toFixed(4)} CAD${summary.fxRate.stale ? ' (cached)' : ''}`
              : 'Exchange rate unavailable'}
          </p>
        )}
      </section>
    ),
    watchlist: watchlist.length > 0 && (
      <WatchlistCard
        holdings={holdings}
        sort={optionsFor('watchlist').sort}
        columns={columnsOf('watchlist', optionsFor('watchlist'))}
      />
    ),
    accounts: (
      <section className={styles.wsAccountsSection} aria-label={accountsHeading}>
        <div className={styles.wsSectionHeader}>
          <Link href="/accounts?tab=accounts" className={styles.wsSectionTitleLink}>
            <span>{accountsHeading}</span>
            {activeAccountsWithReturn.length < accounts.length && (
              <span className={styles.wsSectionCount}>
                {activeAccountsWithReturn.length} of {accounts.length}
              </span>
            )}
            <ChevronRight size={17} />
          </Link>

          <div className={styles.wsAccountControls}>
            <button
              className={styles.wsAccountFilterPill}
              onClick={() => setIsEditModalOpen(true)}
              aria-label="Edit favorites"
              title="Edit favorites"
            >
              <Settings2 size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className={styles.wsAccountListCard}>
          {activeAccountsWithReturn.length === 0 ? (
            <EmptyState
              title="No favorite accounts"
              description="Use the settings icon to pick accounts to show on your dashboard."
            />
          ) : (
            activeAccountsWithReturn.map((acct) => (
              <Link
                key={acct.id}
                href={`/accounts/${encodeURIComponent(acct.id)}`}
                className={styles.wsAccountRow}
              >
                <div className={styles.wsAccountLeft}>
                  <span className={styles.wsAccountTitle}>{acct.shortLabel}</span>
                  <span className={styles.wsAccountSub}>
                    {formatAccountBrokerLabel(acct, brokerageLabel)}
                  </span>
                </div>
                <div className={styles.wsAccountRight}>
                  {/* The figures picked for the card, in their order. */}
                  {columnsOf('accounts', optionsFor('accounts')).map((column) =>
                    column === 'balance' ? (
                      <span key={column} className={`${styles.wsAccountBal} tabular-nums`}>
                        {maskOrFormat(acct.totalBalance, acct.currency)}
                      </span>
                    ) : transactionsLoading ? (
                      !hideBalances && <Skeleton key={column} width={96} />
                    ) : (
                      acct.returnPct !== null &&
                      !hideBalances && (
                        <span
                          key={column}
                          className={`${
                            acct.returnPct >= 0 ? styles.wsAccountGainPos : styles.wsAccountGainNeg
                          } tabular-nums`}
                        >
                          {acct.returnPct >= 0 ? '+ ' : '- '}
                          {Math.abs(acct.returnPct).toFixed(2)}% all time
                        </span>
                      )
                    )
                  )}
                </div>
              </Link>
            ))
          )}
        </div>
      </section>
    ),
    comingUp: transactionsLoading ? (
      <LoadingSpinner />
    ) : (
      <ComingUpCard
        dividends={dividendSummary}
        transactions={transactions}
        accounts={accounts}
        fxRate={fxRate}
      />
    ),
    movers: moversCard,
  };
  // Each card, from its own settings; a card added to the layout is drawn like the rest.
  const cardFor = (id) => {
    const kind = kindOf(id);
    if (kind === 'chart') return chartCard(id);
    if (kind === 'kpis') return kpisCard(id);
    if (kind === 'holdings') return holdingsCard(id);
    if (kind === 'allocation') return allocationCard(id);
    if (kind === 'transactions') return transactionsCard(id);
    if (kind === 'price')
      return (
        <StockPriceCard
          symbol={optionsFor(id).symbol}
          change={optionsFor(id).change}
          holdings={summary.holdings}
          isSample={isSample}
        />
      );
    if (kind === 'target') return <TargetProgressCard holdings={summary.holdings} />;
    if (kind === 'dividend')
      return transactionsLoading ? <LoadingSpinner /> : <NextDividendCard dividends={dividendSummary} />;
    if (kind === 'cash') return <CashCard accounts={accounts} account={optionsFor(id).account} fxRate={fxRate} />;
    return id === kind ? sections[id] : null;
  };
  const cards = Object.fromEntries(
    visibleSections(dashboardLayout)
      .filter((id) => !generic || isGenericCard(id))
      .map((id) => [id, cardFor(id)])
  );
  const rows = toRows(
    Object.keys(cards).filter((id) => cards[id]),
    dashboardLayout
  );

  return (
    <div className={styles.page}>
      {/* Stays at the top while the page scrolls (see .stickyHeader) */}
      <PageHeader
        compact
        className={styles.stickyHeader}
        title="Dashboard"
        subtitle={<MarketStatus />}
        isSample={isSample}
        badge={
          <CustomizeDashboard
            onArrange={arranging ? undefined : () => setArranging(true)}
            accounts={accounts}
            symbols={[...new Set([...summary.holdings.map(quoteSymbolOf).filter(Boolean), ...watchlist])].sort()}
          />
        }>
        {/* Up here, so it stays whatever the layout. */}
        <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />
        {onSyncAll ? (
          <Button
            variant="primary"
            size="sm"
            className={styles.syncButton}
            onClick={onSyncAll}
            disabled={syncing}
            aria-label={syncing ? 'Syncing' : 'Sync'}
            title={syncing ? 'Syncing…' : 'Sync all brokerages'}
          >
            <RefreshCw size={14} className={syncing ? styles.spinning : ''} aria-hidden="true" />
            {/* On a phone only the icon shows. */}
            <span className={styles.syncLabel}>{syncing ? 'Syncing…' : 'Sync'}</span>
          </Button>
        ) : (
          <Link href="/positions?action=add">
            <Button variant="primary" size="sm" className={styles.syncButton} aria-label="Add position" title="Add position">
              <Plus size={14} aria-hidden="true" />
              <span className={styles.syncLabel}>Add position</span>
            </Button>
          </Link>
        )}
      </PageHeader>


      {syncMessage && (
        <div className={styles.syncNotice} role="status">
          {syncMessage}
          {syncWarnings.length > 0 && (
            <details>
              <summary>
                {syncWarnings.length === 1
                  ? '1 thing could not be updated'
                  : `${syncWarnings.length} things could not be updated`}
              </summary>
              <ul>
                {syncWarnings.map((warning, i) => (
                  <li key={i}>{warning}</li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}


      {!transactionsLoading && <MissedBuysPrompt transactions={transactions} accounts={accounts} />}

      {generic && <GetStartedCard hasWatchlist={watchlist.length > 0} />}

      {arranging && (
        <ArrangeDashboard cardFor={cardFor} generic={generic} onDone={() => setArranging(false)} />
      )}

      {!arranging && (
        <div className={styles.cards}>
          {rows.map(({ ids, spans }) => (
            <div
              key={ids.join()}
              className={styles.sectionRow}
              style={{ '--row-columns': rowColumns(spans, dashboardLayout.isMine) }}
            >
              {ids.map((id) => (
                <div
                  key={id}
                  className={`${styles.cell} ${isPhoneHalf(dashboardLayout, id) ? styles.phoneHalf : ''}`}
                >
                  {cards[id]}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {isEditModalOpen && (
        <EditFavoritesModal
          isOpen={isEditModalOpen}
          onClose={() => setIsEditModalOpen(false)}
          accounts={accounts}
          favoriteAccountIds={favoriteAccounts}
          onSave={setFavoriteAccounts}
        />
      )}

      {showSyncCard && (
        <Card
          title="Accounts & sync status"
          actions={
            <Link href="/accounts">
              <Button variant="secondary" size="sm" pill>
                Manage
              </Button>
            </Link>
          }
        >
          {connections.length === 0 ? (
            <EmptyState
              title="No brokerages linked"
              description="Link Wealthsimple or Questrade via SnapTrade or import a CSV."
            />
          ) : (
            <div className={styles.syncGrid}>
              {sortByBrokerage(connections).map((conn) => (
                <div key={conn.id} className={styles.syncRow}>
                  <div className={styles.syncLeft}>
                    <div>
                      <div className={styles.syncName}>{brokerageLabel(conn.brokerageName)}</div>
                      <div className={styles.syncTime}>
                        {isWaitingForAccounts(conn) ? (
                          WAITING_FOR_ACCOUNTS_NOTE
                        ) : (
                          <>
                            Synced <RelativeTime date={conn.lastSyncedAt} /> · {conn.accountCount}{' '}
                            {conn.accountCount === 1 ? 'account' : 'accounts'}
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <Badge tone={statusTone(conn.connectionStatus)} dot>
                    {conn.connectionStatus === 'needs_reauth'
                      ? 'Re-auth'
                      : conn.connectionStatus}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      <footer className={styles.syncLine}>
        {!showSyncCard &&
          sortByBrokerage(connections).map((conn) => (
            <span key={conn.id}>
              {brokerageLabel(conn.brokerageName)}{' '}
              {isWaitingForAccounts(conn) ? (
                'waiting for accounts'
              ) : (
                <>
                  {conn.connectionStatus === 'manual' ? 'updated' : 'synced'}{' '}
                  <RelativeTime date={conn.lastSyncedAt} />
                </>
              )}
            </span>
          ))}
        <span>
          Exchange rate: {summary.fxRate.source}
          {summary.fxRate.recordedAt ? ` (${formatShortDate(summary.fxRate.recordedAt)})` : ''}
        </span>
        {!showSyncCard && <Link href="/accounts">Manage connections</Link>}
      </footer>
    </div>
  );
}
