'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Download, Pencil } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { convertCurrency } from '@/lib/portfolio/calculator';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { formatCurrency, formatPercent, formatShortDate, HIDDEN_AMOUNT } from '@/utils/format';
import { DividendBreakdown } from './DividendBreakdown';
import styles from './DividendsView.module.css';

const UPCOMING_PREVIEW = 6;
const SYMBOL_PREVIEW = 8;
const PAYOUT_PREVIEW = 10;

const PAYOUT_SORTS = {
  'date-desc': { label: 'Newest', compare: (a, b) => compareText(b.date, a.date) },
  'date-asc': { label: 'Oldest', compare: (a, b) => compareText(a.date, b.date) },
  'amount-desc': {
    label: 'Highest amount',
    compare: (a, b) => Number(b.displayAmount || 0) - Number(a.displayAmount || 0),
  },
  'amount-asc': {
    label: 'Lowest amount',
    compare: (a, b) => Number(a.displayAmount || 0) - Number(b.displayAmount || 0),
  },
  symbol: { label: 'Symbol', compare: (a, b) => compareText(a.symbol, b.symbol) },
  account: { label: 'Account', compare: (a, b) => compareText(a.accountName, b.accountName) },
  brokerage: {
    label: 'Brokerage',
    compare: (a, b) => compareText(a.brokerageName, b.brokerageName),
  },
};

const STATUS_FILTERS = [
  { value: 'UPCOMING', label: 'Upcoming' },
  { value: 'PENDING', label: 'Pending' },
  { value: 'RECEIVED', label: 'Received' },
  { value: 'ALL', label: 'All' },
];

function compareText(a, b) {
  return String(a || '').localeCompare(String(b || ''));
}

const statusTone = (status) =>
  status === 'Received' ? 'emerald' : status === 'Upcoming' ? 'blue' : 'amber';

function SectionHeading({ id, title, children }) {
  return (
    <div className={styles.sectionHeading}>
      <h2 id={id}>{title}</h2>
      {children && <div className={styles.sectionActions}>{children}</div>}
    </div>
  );
}

function SymbolRow({ ticker, symbol, assetType, badge, sub, value, valueSub, positive, href }) {
  const content = (
    <>
      <div className={styles.rowLeft}>
        <InstrumentLogo symbol={ticker || symbol} assetType={assetType} size={36} />
        <div className={styles.rowText}>
          <div className={styles.rowTitle}>
            {symbol}
            {badge}
          </div>
          <div className={styles.rowSub}>{sub}</div>
        </div>
      </div>
      <div className={`${styles.rowRight} tabular-nums`}>
        <span className={`${styles.rowValue} ${positive ? styles.positive : ''}`}>{value}</span>
        {valueSub && <span className={styles.rowSub}>{valueSub}</span>}
      </div>
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} className={styles.row}>
          {content}
        </Link>
      ) : (
        <div className={styles.row}>{content}</div>
      )}
    </li>
  );
}

function ShowAllButton({ total, limit, open, onToggle }) {
  if (total <= limit) return null;
  return (
    <button type="button" className={styles.showAll} aria-expanded={open} onClick={onToggle}>
      {open ? 'Show less' : `Show all (${total})`}
    </button>
  );
}

export function DividendsView({
  transactions = [],
  holdings = [],
  fxRate = null,
  isSample = false,
}) {
  const { displayCurrency, setDisplayCurrency, hideBalances } = usePreferences();
  const [monthlyGoal, setMonthlyGoal] = useState(() => {
    if (typeof window === 'undefined') return 150;
    const raw = window.localStorage.getItem('uw_dividend_goal_monthly');
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 150;
  });
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [brokerFilter, setBrokerFilter] = useState('ALL');
  const [chartPeriod, setChartPeriod] = useState('12M');
  const [hoverIdx, setHoverIdx] = useState(null);
  const [upcomingStatusFilter, setUpcomingStatusFilter] = useState('UPCOMING');
  const [expanded, setExpanded] = useState({});
  const [payoutSearch, setPayoutSearch] = useState('');
  const [payoutSort, setPayoutSort] = useState('date-desc');

  const toggleExpanded = (key) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const brokerOptions = useMemo(
    () =>
      Array.from(
        new Set(
          [
            ...holdings.map((h) => h.brokerageName),
            ...transactions.map((t) => t.brokerageName),
          ].filter(Boolean)
        )
      ).sort(),
    [holdings, transactions]
  );

  const scopedTransactions = useMemo(
    () =>
      brokerFilter === 'ALL'
        ? transactions
        : transactions.filter((t) => t.brokerageName === brokerFilter),
    [transactions, brokerFilter]
  );

  const scopedHoldings = useMemo(
    () =>
      brokerFilter === 'ALL'
        ? holdings
        : holdings.filter((h) => h.brokerageName === brokerFilter),
    [holdings, brokerFilter]
  );

  const analytics = useMemo(
    () =>
      buildDividendAnalytics({
        transactions: scopedTransactions,
        holdings: scopedHoldings,
        fxRate,
        displayCurrency,
      }),
    [scopedTransactions, scopedHoldings, fxRate, displayCurrency]
  );

  const yieldOnCostPct = useMemo(() => {
    const usdToCad = Number(fxRate?.rate) > 0 ? Number(fxRate.rate) : 1.432;
    let totalCostDisplay = 0;
    for (const h of scopedHoldings) {
      const qty = Number(h.quantity || 0);
      const avg = Number(h.averageCost);
      if (qty > 0 && Number.isFinite(avg) && avg > 0 && h.costBasisReliable !== false) {
        const nativeCost = qty * avg;
        const converted = convertCurrency(
          nativeCost,
          (h.currency || 'CAD').toUpperCase(),
          displayCurrency,
          usdToCad
        );
        if (converted !== null) totalCostDisplay += converted;
      }
    }
    if (totalCostDisplay <= 0 || !analytics.totals.expectedNextYear) return null;
    return (analytics.totals.expectedNextYear / totalCostDisplay) * 100;
  }, [scopedHoldings, fxRate, displayCurrency, analytics.totals.expectedNextYear]);

  const goalProgressPct =
    monthlyGoal > 0
      ? Math.min(100, (analytics.totals.expectedNextYearMonthly / monthlyGoal) * 100)
      : 0;

  const saveGoal = (e) => {
    e.preventDefault();
    const val = Number(goalDraft);
    if (Number.isFinite(val) && val > 0) {
      setMonthlyGoal(val);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem('uw_dividend_goal_monthly', String(val));
      }
    }
    setEditingGoal(false);
  };

  const maskOrFormat = (val, curr = displayCurrency) => {
    if (hideBalances) return HIDDEN_AMOUNT;
    return formatCurrency(val, curr);
  };

  const chartSeries = useMemo(() => {
    if (chartPeriod === 'YEARLY') {
      return [...analytics.yearlyBreakdown]
        .sort((a, b) => a.year - b.year)
        .map((y) => ({
          key: String(y.year),
          label: String(y.year),
          amount: y.total,
          sub: `${y.year} · ${y.count} payouts`,
        }));
    }
    if (chartPeriod === '12M') {
      return analytics.trailing12Months.map((m) => ({
        key: m.key,
        label: m.label,
        amount: m.amount,
        sub: m.label,
      }));
    }
    const yearSeries = analytics.monthlyByYear[Number(chartPeriod)] || [];
    return yearSeries.map((m) => ({
      key: m.key,
      label: m.label,
      amount: m.amount,
      sub: `${m.label} ${m.year}`,
    }));
  }, [analytics, chartPeriod]);

  const maxBar = useMemo(
    () => Math.max(...chartSeries.map((d) => d.amount), 1),
    [chartSeries]
  );

  const periodTotal = useMemo(
    () => chartSeries.reduce((sum, item) => sum + item.amount, 0),
    [chartSeries]
  );

  const activeBar =
    hoverIdx !== null && chartSeries[hoverIdx] ? chartSeries[hoverIdx] : null;

  // Unified By-Symbol list merging projected next-year + lifetime earned
  const unifiedSymbols = useMemo(() => {
    const map = new Map();
    for (const p of analytics.projectedBySymbol || []) {
      map.set(p.symbol, {
        symbol: p.symbol,
        rawTicker: p.rawTicker,
        assetType: p.assetType,
        cadence: p.cadence,
        marketValueDisplay: p.marketValueDisplay,
        impliedYieldPct: p.impliedYieldPct,
        expectedAnnual: p.expectedAnnual,
        expectedMonthlyAvg: p.expectedMonthlyAvg,
        lifetimeTotal: p.historicalEarned || 0,
        payoutCount: 0,
        lastDate: null,
        currentlyHeld: true,
      });
    }
    for (const l of analytics.topLifetimeSymbols || []) {
      const existing = map.get(l.symbol);
      if (existing) {
        existing.lifetimeTotal = l.total;
        existing.payoutCount = l.count;
        existing.lastDate = l.lastDate;
        existing.currentlyHeld = l.currentlyHeld;
      } else {
        map.set(l.symbol, {
          symbol: l.symbol,
          rawTicker: l.rawTicker,
          assetType: l.assetType,
          cadence: '—',
          marketValueDisplay: 0,
          impliedYieldPct: 0,
          expectedAnnual: 0,
          expectedMonthlyAvg: 0,
          lifetimeTotal: l.total,
          payoutCount: l.count,
          lastDate: l.lastDate,
          currentlyHeld: Boolean(l.currentlyHeld),
        });
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => b.expectedAnnual - a.expectedAnnual || b.lifetimeTotal - a.lifetimeTotal
    );
  }, [analytics.projectedBySymbol, analytics.topLifetimeSymbols]);

  const curMonth = analytics.upcomingThisMonth;
  const nxtMonth = analytics.upcomingNextMonth;
  const combinedUpcoming = useMemo(
    () => [...(curMonth?.items || []), ...(nxtMonth?.items || [])],
    [curMonth, nxtMonth]
  );

  const visibleUpcomingItems = useMemo(
    () =>
      upcomingStatusFilter === 'ALL'
        ? combinedUpcoming
        : combinedUpcoming.filter((i) => i.status.toUpperCase() === upcomingStatusFilter),
    [upcomingStatusFilter, combinedUpcoming]
  );

  const visiblePayouts = useMemo(() => {
    const q = payoutSearch.trim().toLowerCase();
    return analytics.payouts
      .filter(
        (p) =>
          !q ||
          [p.symbol, p.brokerageName, p.accountName, p.date].some((field) =>
            String(field || '').toLowerCase().includes(q)
          )
      )
      .sort(PAYOUT_SORTS[payoutSort].compare);
  }, [analytics.payouts, payoutSearch, payoutSort]);

  const exportPayoutsCsv = () => {
    const header = [
      'Date',
      'Symbol',
      'Brokerage',
      'Account',
      `Amount (${displayCurrency})`,
      'Native Amount',
      'Native Currency',
    ];
    const rows = visiblePayouts.map((p) => [
      p.date || '',
      p.symbol || '',
      p.brokerageName || '',
      p.accountName || '',
      Number(p.displayAmount || 0).toFixed(2),
      Number(p.nativeAmount || 0).toFixed(2),
      p.nativeCurrency || '',
    ]);
    const csv = [header, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dividend-payouts-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const { totals } = analytics;
  const limitTo = (items, key, limit) => (expanded[key] ? items : items.slice(0, limit));
  const holdingHref = (item) => `/positions/${encodeURIComponent(item.rawTicker || item.symbol)}`;
  const periods = [
    { value: '12M', label: '12M' },
    ...analytics.availableYears.map((yr) => ({ value: String(yr), label: String(yr) })),
    { value: 'YEARLY', label: 'Yearly' },
  ];
  const largestYear = Math.max(0, ...analytics.yearlyBreakdown.map((yr) => yr.total));

  return (
    <div className={styles.page}>
      <header className={styles.topBar}>
        <div className={styles.titleGroup}>
          <h1 className={styles.eyebrow}>Dividends</h1>
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
        </div>
        {brokerOptions.length > 1 && (
          <FilterPillDropdown
            prefix="Showing:"
            ariaLabel="Filter dividends by brokerage"
            value={brokerFilter}
            options={[
              { value: 'ALL', label: 'All Brokerages' },
              ...brokerOptions.map((b) => ({ value: b, label: b })),
            ]}
            onChange={(val) => {
              setBrokerFilter(val);
              setHoverIdx(null);
            }}
          />
        )}
      </header>

      <section className={styles.hero} aria-label="Dividends earned">
        <div className={styles.heroRow}>
          <div className={styles.heroAmountRow}>
            <span className={`${styles.heroAmount} tabular-nums`}>
              {maskOrFormat(totals.totalEarned)}
            </span>
            <span className={styles.heroCurrency}>{displayCurrency}</span>
          </div>
          <div className={styles.currencySwitch} role="group" aria-label="Display currency">
            {['CAD', 'USD'].map((curr) => (
              <button
                key={curr}
                type="button"
                className={`${styles.currencyBtn} ${
                  displayCurrency === curr ? styles.currencyBtnActive : ''
                }`}
                aria-pressed={displayCurrency === curr}
                onClick={() => setDisplayCurrency(curr)}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
        <div className={`${styles.heroReturn} tabular-nums`}>
          <span className={styles.positive}>
            {maskOrFormat(totals.totalEarnedYtd)} in {analytics.currentYear}
          </span>
          <span className={styles.muted}>
            {' '}
            · {totals.totalPayoutCount} {totals.totalPayoutCount === 1 ? 'payout' : 'payouts'} all
            time
          </span>
        </div>
      </section>

      <section aria-label="Dividend history chart">
        {totals.totalPayoutCount === 0 ? (
          <EmptyState
            title="No dividends recorded yet"
            description="Sync Wealthsimple or Questrade, or import an activity CSV containing dividend transactions."
          />
        ) : (
          <>
            <div className={`${styles.chartCaption} tabular-nums`} aria-live="polite">
              {activeBar ? (
                <>
                  {activeBar.sub}: <strong>{maskOrFormat(activeBar.amount)}</strong>
                </>
              ) : (
                <>
                  {chartPeriod === '12M'
                    ? 'Last 12 months'
                    : chartPeriod === 'YEARLY'
                      ? 'All years'
                      : chartPeriod}
                  : <strong>{maskOrFormat(periodTotal)}</strong>
                </>
              )}
            </div>
            <div className={styles.barsScroll}>
              <div className={styles.barsRow} role="img" aria-label="Dividend income bar chart">
                {chartSeries.map((d, idx) => (
                  <div
                    key={d.key}
                    className={styles.barCol}
                    onMouseEnter={() => setHoverIdx(idx)}
                    onMouseLeave={() => setHoverIdx(null)}
                    onClick={() => setHoverIdx(idx)}
                  >
                    <div className={`${styles.barAmount} tabular-nums`}>
                      {d.amount > 0 && !hideBalances
                        ? d.amount >= 1000
                          ? `$${(d.amount / 1000).toFixed(1)}k`
                          : `$${Math.round(d.amount)}`
                        : ''}
                    </div>
                    <div className={styles.barTrack}>
                      <div
                        className={`${styles.barFill} ${hoverIdx === idx ? styles.barFillActive : ''}`}
                        style={{
                          height: `${d.amount > 0 ? Math.max((d.amount / maxBar) * 100, 4) : 0}%`,
                        }}
                      />
                    </div>
                    <span className={styles.barLabel}>
                      {d.label.split(' ')[0]}
                      {d.label.includes(' ') && (
                        <span className={styles.barYear}> {d.label.split(' ')[1]}</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <div className={styles.periodRow} role="group" aria-label="Dividend chart period">
              {periods.map((period) => (
                <button
                  key={period.value}
                  type="button"
                  className={`${styles.periodBtn} ${
                    chartPeriod === period.value ? styles.periodBtnActive : ''
                  }`}
                  aria-pressed={chartPeriod === period.value}
                  onClick={() => {
                    setChartPeriod(period.value);
                    setHoverIdx(null);
                  }}
                >
                  {period.label}
                </button>
              ))}
            </div>
          </>
        )}
      </section>

      {analytics.topLifetimeSymbols.length > 0 && (
        <Card title="Top dividend payers" subtitle="Dividends earned for all time">
          <DividendBreakdown symbols={analytics.topLifetimeSymbols} formatAmount={(value) => maskOrFormat(value)} />
        </Card>
      )}

      <Card title={`Expected in ${analytics.nextYear}`}>
        <div className={styles.expectedRow}>
          <span className={`${styles.expectedValue} tabular-nums`}>
            {maskOrFormat(totals.expectedNextYear)}
          </span>
          <span className={styles.heroCurrency}>{displayCurrency}</span>
        </div>
        <dl className={styles.stats}>
          <div>
            <dt>Monthly average</dt>
            <dd className="tabular-nums">{maskOrFormat(totals.expectedNextYearMonthly)}</dd>
          </div>
          <div>
            <dt>Last 12 months average</dt>
            <dd className="tabular-nums">{maskOrFormat(totals.trailingMonthlyAvg)}</dd>
          </div>
          <div>
            <dt>Portfolio yield</dt>
            <dd className="tabular-nums">
              {formatPercent(totals.portfolioForwardYieldPct, { decimals: 2 })}
            </dd>
          </div>
          <div>
            <dt>Yield on cost</dt>
            <dd className="tabular-nums">
              {yieldOnCostPct !== null ? formatPercent(yieldOnCostPct, { decimals: 2 }) : '—'}
            </dd>
          </div>
        </dl>

        <section className={styles.goal} aria-label="Monthly dividend goal">
          <div className={styles.goalHeader}>
            <h3>Monthly goal</h3>
            {editingGoal ? (
              <form className={styles.goalForm} onSubmit={saveGoal}>
                <input
                  type="number"
                  min="1"
                  step="any"
                  className={styles.goalInput}
                  value={goalDraft}
                  onChange={(e) => setGoalDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setEditingGoal(false);
                  }}
                  aria-label="Monthly dividend goal amount"
                  autoFocus
                />
                <button type="submit" className={styles.pillBtn}>
                  Save
                </button>
                <button
                  type="button"
                  className={styles.pillBtn}
                  onClick={() => setEditingGoal(false)}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <div className={styles.goalForm}>
                <span className={`${styles.goalMeta} tabular-nums`}>
                  {maskOrFormat(totals.expectedNextYearMonthly)} of {maskOrFormat(monthlyGoal)} (
                  {goalProgressPct.toFixed(0)}%)
                </span>
                <button
                  type="button"
                  className={styles.pillBtn}
                  aria-label="Edit monthly goal"
                  onClick={() => {
                    setGoalDraft(String(monthlyGoal));
                    setEditingGoal(true);
                  }}
                >
                  <Pencil size={12} aria-hidden="true" />
                  Edit
                </button>
              </div>
            )}
          </div>
          <div className={styles.meterTrack}>
            <div className={styles.meterFill} style={{ width: `${goalProgressPct}%` }} />
          </div>
        </section>
      </Card>

      {analytics.yearlyBreakdown.length > 0 && (
        <Card title="Dividends by year">
          <ul className={styles.yearList}>
            {analytics.yearlyBreakdown.map((yr) => (
              <li key={yr.year} className={styles.yearRow}>
                <span className={`${styles.yearLabel} tabular-nums`}>{yr.year}</span>
                <div className={styles.meterTrack} aria-hidden="true">
                  <div
                    className={styles.meterFill}
                    style={{
                      width: `${
                        largestYear > 0 ? Math.max(4, (yr.total / largestYear) * 100) : 0
                      }%`,
                    }}
                  />
                </div>
                <div className={`${styles.yearRight} tabular-nums`}>
                  <strong>{maskOrFormat(yr.total)}</strong>
                  <span className={styles.rowSub}>
                    {yr.count} {yr.count === 1 ? 'payout' : 'payouts'} · avg{' '}
                    {maskOrFormat(yr.monthlyAverage)} per paying month
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <section className={styles.listSection} aria-labelledby="dividends-upcoming">
        <SectionHeading id="dividends-upcoming" title="Upcoming dividends">
          <FilterPillDropdown
            prefix="Show:"
            ariaLabel="Filter upcoming by status"
            value={upcomingStatusFilter}
            options={STATUS_FILTERS}
            onChange={setUpcomingStatusFilter}
            isActive={upcomingStatusFilter !== 'UPCOMING'}
          />
        </SectionHeading>
        <p className={`${styles.sectionSub} tabular-nums`}>
          {curMonth?.shortMonth || 'This month'}: {maskOrFormat(curMonth?.totalReceived || 0)}{' '}
          received, {maskOrFormat(curMonth?.totalRemaining || 0)} to come ·{' '}
          {nxtMonth?.shortMonth || 'Next month'}: {maskOrFormat(nxtMonth?.totalExpected || 0)}{' '}
          expected
        </p>
        {visibleUpcomingItems.length === 0 ? (
          <EmptyState
            title="Nothing to show"
            description="No dividends with this status for this month or next month."
          />
        ) : (
          <ul className={styles.list}>
            {limitTo(visibleUpcomingItems, 'upcoming', UPCOMING_PREVIEW).map((item) => (
              <SymbolRow
                key={`${item.monthKey}-${item.symbol}`}
                ticker={item.rawTicker}
                symbol={item.symbol}
                assetType={item.assetType}
                href={holdingHref(item)}
                badge={
                  <Badge tone={statusTone(item.status)} dot>
                    {item.status}
                  </Badge>
                }
                sub={`${item.status !== 'Received' ? '~' : ''}${formatShortDate(
                  item.estimatedDate
                )} · ${item.cadence}`}
                value={maskOrFormat(item.estimatedAmount)}
                positive
              />
            ))}
          </ul>
        )}
        <ShowAllButton
          total={visibleUpcomingItems.length}
          limit={UPCOMING_PREVIEW}
          open={Boolean(expanded.upcoming)}
          onToggle={() => toggleExpanded('upcoming')}
        />
      </section>

      <section className={styles.listSection} aria-labelledby="dividends-symbols">
        <SectionHeading id="dividends-symbols" title={`By holding (${unifiedSymbols.length})`} />
        {unifiedSymbols.length === 0 ? (
          <EmptyState
            title="No dividend holdings yet"
            description="Sync Wealthsimple or Questrade, or import an activity CSV with dividend transactions."
          />
        ) : (
          <ul className={styles.list}>
            {limitTo(unifiedSymbols, 'symbols', SYMBOL_PREVIEW).map((item) => (
              <SymbolRow
                key={item.symbol}
                ticker={item.rawTicker}
                symbol={item.symbol}
                assetType={item.assetType}
                href={item.currentlyHeld ? holdingHref(item) : null}
                badge={!item.currentlyHeld && <Badge tone="amber">Sold</Badge>}
                sub={[
                  item.cadence !== '—' ? item.cadence : null,
                  item.impliedYieldPct > 0
                    ? `${formatPercent(item.impliedYieldPct, { decimals: 2 })} yield`
                    : null,
                  item.marketValueDisplay > 0
                    ? `${maskOrFormat(item.marketValueDisplay)} held`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                value={item.expectedAnnual > 0 ? `${maskOrFormat(item.expectedAnnual)}/yr` : '—'}
                positive={item.expectedAnnual > 0}
                valueSub={`${maskOrFormat(item.lifetimeTotal)} earned${
                  item.payoutCount
                    ? ` · ${item.payoutCount} ${item.payoutCount === 1 ? 'payout' : 'payouts'}`
                    : ''
                }`}
              />
            ))}
          </ul>
        )}
        <ShowAllButton
          total={unifiedSymbols.length}
          limit={SYMBOL_PREVIEW}
          open={Boolean(expanded.symbols)}
          onToggle={() => toggleExpanded('symbols')}
        />
      </section>

      <section className={styles.listSection} aria-labelledby="dividends-payouts">
        <SectionHeading
          id="dividends-payouts"
          title={`Payout history (${analytics.payouts.length})`}
        >
          <input
            type="search"
            className={styles.search}
            value={payoutSearch}
            onChange={(e) => setPayoutSearch(e.target.value)}
            placeholder="Search symbol or account"
            aria-label="Search dividend payouts"
          />
          <FilterPillDropdown
            prefix="Sort:"
            ariaLabel="Sort dividend payouts"
            value={payoutSort}
            options={Object.entries(PAYOUT_SORTS).map(([value, { label }]) => ({ value, label }))}
            onChange={setPayoutSort}
            isActive={payoutSort !== 'date-desc'}
          />
          {visiblePayouts.length > 0 && (
            <button type="button" className={styles.pillBtn} onClick={exportPayoutsCsv}>
              <Download size={13} aria-hidden="true" />
              Export CSV
            </button>
          )}
        </SectionHeading>
        {visiblePayouts.length === 0 ? (
          <EmptyState
            title="No payouts found"
            description={
              payoutSearch.trim()
                ? 'No dividend payouts match your search.'
                : 'Recorded dividend payouts will appear here.'
            }
          />
        ) : (
          <ul className={styles.list}>
            {limitTo(visiblePayouts, 'payouts', PAYOUT_PREVIEW).map((p) => (
              <SymbolRow
                key={p.id}
                ticker={p.rawTicker}
                symbol={p.symbol}
                assetType={p.assetType}
                sub={`${formatShortDate(p.date)} · ${p.accountName} · ${p.brokerageName}`}
                value={`+${maskOrFormat(p.displayAmount)}`}
                positive
                valueSub={
                  p.nativeCurrency !== displayCurrency && !hideBalances
                    ? `${formatCurrency(p.nativeAmount, p.nativeCurrency)} ${p.nativeCurrency}`
                    : null
                }
              />
            ))}
          </ul>
        )}
        <ShowAllButton
          total={visiblePayouts.length}
          limit={PAYOUT_PREVIEW}
          open={Boolean(expanded.payouts)}
          onToggle={() => toggleExpanded('payouts')}
        />
      </section>
    </div>
  );
}
