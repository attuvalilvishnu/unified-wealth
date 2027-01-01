'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CalendarClock, ChevronDown, ChevronRight, Download, HandCoins, Pencil } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { CurrencySwitch } from '@/components/common/CurrencySwitch';
import { Badge } from '@/components/common/Badge';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { Modal } from '@/components/common/Modal';
import { PillSwitch } from '@/components/common/PillSwitch';
import { SideRailLayout } from '@/components/common/SideRail';
import { useCompactViewport } from '@/lib/hooks/useCompactViewport';
import { usePreferences, useBrokerageLabel } from '@/components/layout/PreferencesContext';
import { listBrokerages } from '@/lib/portfolio/brokerages';
import { accountKey, listAccounts } from '@/lib/portfolio/accountFilter';
import { convertCurrency } from '@/lib/portfolio/calculator';
import {
  buildDividendAnalytics,
  isDividendTransaction,
  dividendsForPeriod,
  dividendsHref,
  EXPECTED_PERIOD,
  formatPayoutCount,
  parseDividendPeriod,
} from '@/lib/portfolio/dividends';
import { formatCurrency, formatPercent, formatShortDate, HIDDEN_AMOUNT } from '@/utils/format';
import { DividendBreakdown } from './DividendBreakdown';
import { DividendForecast } from './DividendForecast';
import { ShowAllButton } from './ShowAllButton';
import { DividendsHeading } from './DividendsHeading';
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

const CHANGE_GROUPS = [
  { reason: 'sold', title: 'Sold since', badge: <Badge tone="amber">Sold</Badge> },
  { reason: 'less', title: 'Paying less', badge: null },
  { reason: 'new', title: 'New payers', badge: <Badge tone="emerald">New</Badge> },
  { reason: 'more', title: 'Paying more', badge: null },
];

/**
 * Holding by holding, what was paid in the last 12 months against what is expected next year:
 * the reasons the expected yield differs from the last 12 months' (both on today's value).
 */
function YieldChanges({ changes, totals, format, holdingHref }) {
  const signed = (value) => `${value < 0 ? '−' : '+'}${format(Math.abs(value))}`;
  const difference = totals.expectedNextYear - totals.trailing12mEarned;
  return (
    <div className={styles.changes}>
      <dl className={`${styles.changesSummary} tabular-nums`}>
        <div>
          <dt>Last 12 months</dt>
          <dd>{format(totals.trailing12mEarned)}</dd>
          <dd className={styles.rowSub}>
            {formatPercent(totals.trailing12mYieldPct, { decimals: 2 })} yield
          </dd>
        </div>
        <div>
          <dt>Expected next year</dt>
          <dd>{format(totals.expectedNextYear)}</dd>
          <dd className={styles.rowSub}>
            {formatPercent(totals.portfolioForwardYieldPct, { decimals: 2 })} yield
          </dd>
        </div>
        <div>
          <dt>Difference</dt>
          <dd className={difference > 0 ? styles.positive : ''}>{signed(difference)}</dd>
        </div>
      </dl>
      <p className={styles.changesNote}>
        Each holding: what it paid you in the last 12 months, then what it is expected to pay next
        year.
      </p>
      {CHANGE_GROUPS.map(({ reason, title, badge }) => {
        const rows = changes.filter((c) => c.reason === reason);
        if (rows.length === 0) return null;
        return (
          <section key={reason} aria-label={title}>
            <h4 className={styles.changesHeading}>{title}</h4>
            <ul className={styles.list}>
              {rows.map((c) => (
                <SymbolRow
                  key={c.symbol}
                  ticker={c.rawTicker}
                  symbol={c.symbol}
                  assetType={c.assetType}
                  href={reason === 'sold' ? null : holdingHref(c.symbol)}
                  badge={badge}
                  sub={`${format(c.received)} → ${format(c.expected)}`}
                  value={signed(c.change)}
                  positive={c.change > 0}
                />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function SymbolRow({ ticker, symbol, assetType, badge, sub, value, valueSub, positive, href, details }) {
  // Account by account, shown on request (closed to start with)
  const [open, setOpen] = useState(false);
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
  const row = href ? (
    <Link href={href} className={styles.row}>
      {content}
    </Link>
  ) : (
    <div className={styles.row}>{content}</div>
  );
  if (!details || details.length === 0) return <li>{row}</li>;
  return (
    <li>
      <div className={styles.rowWithToggle}>
        {row}
        <button
          type="button"
          className={styles.rowToggle}
          aria-expanded={open}
          aria-label={`${open ? 'Hide' : 'Show'} ${symbol} by account`}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronDown size={16} aria-hidden="true" className={open ? styles.rowToggleOpen : ''} />
        </button>
      </div>
      {open && (
        <ul className={`${styles.accountSplit} tabular-nums`} aria-label={`${symbol} by account`}>
          {details.map((d) => (
            <li key={d.key}>
              <span className={styles.accountSplitName}>
                {d.label}
                {d.sub && <small>{d.sub}</small>}
              </span>
              <span>{d.value}</span>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

const PHONE_QUERY = '(max-width: 720px)';

export function DividendsView({
  transactions = [],
  holdings = [],
  fxRate = null,
  isSample = false,
}) {
  const brokerageLabel = useBrokerageLabel();
  const { displayCurrency, setDisplayCurrency, hideBalances } = usePreferences();
  // Up to a tablet (as the side menu's own breakpoint, 1001px)
  const isMediumScreen = useCompactViewport(1000);
  const [monthlyGoal, setMonthlyGoal] = useState(() => {
    if (typeof window === 'undefined') return 150;
    const raw = window.localStorage.getItem('uw_dividend_goal_monthly');
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 150;
  });
  const [editingGoal, setEditingGoal] = useState(false);
  const [changesOpen, setChangesOpen] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [brokerFilter, setBrokerFilter] = useState('ALL');
  // One account (broker and name), or 'ALL'
  const [accountFilter, setAccountFilter] = useState('ALL');
  const [chartPeriod, setChartPeriod] = useState('12M');
  // Kept in the address, so the cards on other pages can open the same period.
  const periodParam = useSearchParams()?.get('period');
  const earnedPeriod = parseDividendPeriod(periodParam);
  // With no period asked for, a phone opens on the forecast and a wider screen on what was earned.
  useEffect(() => {
    if (!periodParam && window.matchMedia?.(PHONE_QUERY).matches) {
      window.history.replaceState(null, '', dividendsHref(EXPECTED_PERIOD));
    }
    // Only when the page opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The year shown before switching to the forecast, to go back to.
  const [lastEarnedPeriod, setLastEarnedPeriod] = useState('ALL');
  const [hoverIdx, setHoverIdx] = useState(null);
  const [upcomingStatusFilter, setUpcomingStatusFilter] = useState('UPCOMING');
  const [expanded, setExpanded] = useState({});
  const [payoutSearch, setPayoutSearch] = useState('');
  const [payoutSort, setPayoutSort] = useState('date-desc');

  const toggleExpanded = (key) =>
    setExpanded((prev) => ({ ...prev, [key]: !prev[key] }));

  const brokerOptions = useMemo(
    () => listBrokerages([...holdings, ...transactions]),
    [holdings, transactions]
  );

  // The chosen broker first, then (from its accounts) the chosen account
  const brokerTransactions = useMemo(
    () =>
      brokerFilter === 'ALL'
        ? transactions
        : transactions.filter((t) => t.brokerageName === brokerFilter),
    [transactions, brokerFilter]
  );
  const brokerHoldings = useMemo(
    () =>
      brokerFilter === 'ALL'
        ? holdings
        : holdings.filter((h) => h.brokerageName === brokerFilter),
    [holdings, brokerFilter]
  );
  const brokerAnalytics = useMemo(
    () =>
      buildDividendAnalytics({
        transactions: brokerTransactions,
        holdings: brokerHoldings,
        fxRate,
        displayCurrency,
      }),
    [brokerTransactions, brokerHoldings, fxRate, displayCurrency]
  );

  // Only accounts with dividends to show: paid one, or hold something expected to pay
  const accountOptions = useMemo(
    () =>
      listAccounts([
        ...brokerTransactions.filter(isDividendTransaction),
        ...brokerAnalytics.projectedBySymbol
          .filter((p) => p.expectedAnnual > 0)
          .flatMap((p) => p.accounts || []),
      ]),
    [brokerTransactions, brokerAnalytics]
  );
  const shownAccount = accountOptions.some((a) => a.key === accountFilter) ? accountFilter : 'ALL';

  const scopedTransactions = useMemo(
    () =>
      shownAccount === 'ALL'
        ? brokerTransactions
        : brokerTransactions.filter((t) => accountKey(t) === shownAccount),
    [brokerTransactions, shownAccount]
  );
  const scopedHoldings = useMemo(
    () =>
      shownAccount === 'ALL'
        ? brokerHoldings
        : brokerHoldings.filter((h) => accountKey(h) === shownAccount),
    [brokerHoldings, shownAccount]
  );

  const analytics = useMemo(
    () =>
      shownAccount === 'ALL'
        ? brokerAnalytics
        : buildDividendAnalytics({
            transactions: scopedTransactions,
            holdings: scopedHoldings,
            fxRate,
            displayCurrency,
          }),
    [shownAccount, brokerAnalytics, scopedTransactions, scopedHoldings, fxRate, displayCurrency]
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

  const isAllTime = earnedPeriod === 'ALL';
  const isExpected = earnedPeriod === EXPECTED_PERIOD;
  const isYear = !isAllTime && !isExpected;
  const earned = useMemo(
    () => dividendsForPeriod(analytics, earnedPeriod),
    [analytics, earnedPeriod]
  );
  // A chosen year is the only thing charted; for all time the chart has its own buttons.
  const shownChart = isYear ? earnedPeriod : chartPeriod;

  const chartSeries = useMemo(() => {
    if (shownChart === 'YEARLY') {
      return [...analytics.yearlyBreakdown]
        .sort((a, b) => a.year - b.year)
        .map((y) => ({
          key: String(y.year),
          label: String(y.year),
          amount: y.total,
          sub: `${y.year} · ${y.count} payouts`,
        }));
    }
    if (shownChart === '12M') {
      return analytics.trailing12Months.map((m) => ({
        key: m.key,
        label: m.label,
        amount: m.amount,
        sub: m.label,
      }));
    }
    const yearSeries = analytics.monthlyByYear[Number(shownChart)] || [];
    return yearSeries.map((m) => ({
      key: m.key,
      label: m.label,
      amount: m.amount,
      sub: `${m.label} ${m.year}`,
    }));
  }, [analytics, shownChart]);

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

  // For one year: what each holding paid that year. For next year: only what is expected.
  const listedSymbols = useMemo(() => {
    if (isAllTime) return unifiedSymbols;
    if (isExpected) return unifiedSymbols.filter((s) => s.expectedAnnual > 0);
    const known = new Map(unifiedSymbols.map((s) => [s.symbol, s]));
    return earned.payers.map((payer) => ({ ...known.get(payer.symbol), ...payer }));
  }, [isAllTime, isExpected, unifiedSymbols, earned]);

  // Only the months that fall in the chosen period, so a past year has none.
  const upcomingYear = isExpected ? analytics.nextYear : earnedPeriod;
  const inPeriod = (month) =>
    month && (isAllTime || month.monthKey.startsWith(`${upcomingYear}-`)) ? month : null;
  const curMonth = inPeriod(analytics.upcomingThisMonth);
  const nxtMonth = inPeriod(analytics.upcomingNextMonth);
  // The soonest dividend still to come (dated today or later), this month or next. One whose
  // date has gone by without the money arriving ('Pending') is not the next payout.
  const nextPayout = useMemo(
    () =>
      [
        ...(analytics.upcomingThisMonth?.items || []),
        ...(analytics.upcomingNextMonth?.items || []),
      ]
        .filter((i) => i.status === 'Upcoming')
        .sort((a, b) => a.estimatedDate.localeCompare(b.estimatedDate))[0] || null,
    [analytics.upcomingThisMonth, analytics.upcomingNextMonth]
  );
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
    return earned.payouts
      .filter(
        (p) =>
          !q ||
          [p.symbol, p.brokerageName, p.accountName, p.date].some((field) =>
            String(field || '').toLowerCase().includes(q)
          )
      )
      .sort(PAYOUT_SORTS[payoutSort].compare);
  }, [earned.payouts, payoutSearch, payoutSort]);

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
    a.download = `dividend-payouts-${isYear ? `${earnedPeriod}-exported-` : ''}${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const { totals } = analytics;
  const yearSummary = isYear
    ? analytics.yearlyBreakdown.find((yr) => String(yr.year) === earnedPeriod)
    : null;
  // Everything on the page follows the chosen period.
  const handleEarnedPeriod = (period) => {
    window.history.replaceState(null, '', dividendsHref(period));
    setChartPeriod('12M');
    setHoverIdx(null);
    setExpanded({});
  };
  const limitTo = (items, key, limit) => (expanded[key] ? items : items.slice(0, limit));
  const holdingHref = (item) => `/positions/${encodeURIComponent(item.rawTicker || item.symbol)}`;
  const periods = [
    { value: '12M', label: '12M' },
    ...analytics.availableYears.map((yr) => ({ value: String(yr), label: String(yr) })),
    { value: 'YEARLY', label: 'Yearly' },
  ];
  const largestYear = Math.max(0, ...analytics.yearlyBreakdown.map((yr) => yr.total));
  // The account picker, in one place: beside Earned / Forecast up to a tablet, at the end of the
  // brokerage row on a laptop (where Earned / Forecast are on the side menu)
  const pickerBeside = isMediumScreen;
  const accountPicker = accountOptions.length > 1 && (
    <FilterPillDropdown
      ariaLabel="Account"
      prefix="Account:"
      phoneShort
      isActive={shownAccount !== 'ALL'}
      value={shownAccount}
      options={[
        { value: 'ALL', label: 'All accounts', shortLabel: 'All accounts' },
        ...accountOptions.map((a) => ({
          value: a.key,
          label:
            brokerFilter === 'ALL'
              ? `${a.accountName} · ${brokerageLabel(a.brokerageName)}`
              : a.accountName,
          shortLabel: a.accountName,
        })),
      ]}
      onChange={(key) => {
        setAccountFilter(key);
        setHoverIdx(null);
      }}
    />
  );
  // Earned or Forecast: from the tabs, or the side menu on a laptop
  const chooseView = (view) => {
    if (view === 'forecast') {
      setLastEarnedPeriod(earnedPeriod);
      handleEarnedPeriod(EXPECTED_PERIOD);
    } else {
      handleEarnedPeriod(lastEarnedPeriod);
    }
  };

  return (
    <SideRailLayout
      label="Dividends views"
      groups={[
        {
          items: [
            ['earned', 'Earned', HandCoins, dividendsHref(lastEarnedPeriod)],
            ['forecast', 'Forecast', CalendarClock, dividendsHref(EXPECTED_PERIOD)],
          ].map(([value, label, icon, href]) => ({
            id: value,
            label,
            icon,
            href,
            active: (isExpected ? 'forecast' : 'earned') === value,
            onSelect: () => chooseView(value),
          })),
        },
      ]}
    >
    <div className={styles.page}>
      <PageHeader title="Dividends" isSample={isSample}>
        {pickerBeside && <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />}
      </PageHeader>

      <BrokerageTabs
        brokerages={brokerOptions}
        value={brokerFilter}
        onChange={(name) => {
          setBrokerFilter(name);
          // Another broker has other accounts
          setAccountFilter('ALL');
          setHoverIdx(null);
        }}
        // Laptop: the account and CAD / USD at the end of this row, which stays in place
        end={
          pickerBeside ? null : (
            <div className={styles.rowEnd}>
              {accountPicker}
              <CurrencySwitch value={displayCurrency} onChange={setDisplayCurrency} />
            </div>
          )
        }
      />

      <div className={styles.viewRow}>
        <PillSwitch
          label="Dividends view"
          className={styles.viewSwitch}
          value={isExpected ? 'forecast' : 'earned'}
          options={[
            ['earned', 'Earned'],
            ['forecast', 'Forecast'],
          ]}
          onChange={chooseView}
        />
        {pickerBeside && accountPicker}
      </div>

      {!isExpected && (
        <section className={styles.hero} aria-label="Dividends earned">
          <DividendsHeading
            analytics={analytics}
            period={earnedPeriod}
            onChange={handleEarnedPeriod}
            withExpected={false}
          />
          <div className={styles.heroAmountRow}>
            <span className={`${styles.heroAmount} tabular-nums`}>{maskOrFormat(earned.total)}</span>
            <span className={styles.heroCurrency}>{displayCurrency}</span>
          </div>
          <div className={`${styles.heroReturn} tabular-nums`}>
            {isAllTime && (
              <span className={styles.positive}>
                {maskOrFormat(totals.totalEarnedYtd)} in {analytics.currentYear}
              </span>
            )}
            <span className={styles.muted}>
              {isAllTime
                  ? ` · ${formatPayoutCount(earned.payouts.length)} all time`
                  : `${formatPayoutCount(earned.payouts.length)}${
                      yearSummary
                        ? ` · avg ${maskOrFormat(yearSummary.monthlyAverage)} per paying month`
                        : ''
                    }`}
            </span>
          </div>
        </section>
      )}

      {isExpected && (
        <DividendForecast
          title={`Dividends expected in ${analytics.nextYear}`}
          symbols={analytics.projectedBySymbol}
          formatAmount={(value) => maskOrFormat(value)}
          summary={
            <section className={styles.forecastSummary} aria-label="Dividends expected">
              <p className={`${styles.summaryLine} tabular-nums`}>
                <span className={styles.summaryMain}>
                  {maskOrFormat(totals.expectedNextYear)} a year
                </span>
                {/* The year / 12, as the ring works it out, so both show the same cents */}
                <span>about {maskOrFormat(totals.expectedNextYear / 12)} a month</span>
                {nextPayout && (
                  <span>
                    next payout {nextPayout.symbol}, {formatShortDate(nextPayout.estimatedDate)}
                  </span>
                )}
              </p>
              <p className={styles.summaryNote}>Estimate from the last 12 months</p>
            </section>
          }
        />
      )}

      {!isExpected && (
        <section aria-label="Dividend history chart">
          {totals.totalPayoutCount === 0 ? (
            <EmptyState
              title="No dividends recorded yet"
              description="Sync Wealthsimple or Questrade, or import an activity CSV containing dividend transactions."
            />
          ) : isYear && earned.payouts.length === 0 ? (
            <EmptyState
              title={`No dividends in ${earnedPeriod}`}
              description="Pick another year, or All time, to see the rest."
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
                    {shownChart === '12M'
                      ? 'Last 12 months'
                      : shownChart === 'YEARLY'
                        ? 'All years'
                        : shownChart}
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
              {isAllTime && (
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
              )}
            </>
          )}
        </section>
      )}

      {/* The forecast's ring shows the same split */}
      {!isExpected && earned.payers.length > 0 && (
        <Card
          title="Top dividend payers"
          subtitle={
            isExpected
              ? `Dividends expected in ${analytics.nextYear}`
              : `Dividends earned ${earnedPeriod === 'ALL' ? 'for all time' : `in ${earnedPeriod}`}`
          }
        >
          <DividendBreakdown
            symbols={earned.payers}
            formatAmount={(value) => maskOrFormat(value)}
          />
        </Card>
      )}

      {/* Future money: the Forecast view only */}
      {isExpected && (
        <Card title="Goal and yield">
          <dl className={styles.stats}>
            <div title="Expected dividends for a year ÷ what all your holdings are worth today, holdings that pay nothing included">
              <dt>Expected yield</dt>
              <dd className="tabular-nums">
                {formatPercent(totals.portfolioForwardYieldPct, { decimals: 2 })}
              </dd>
            </div>
            <div title="Dividends received in the last 12 months ÷ what all your holdings are worth today, holdings that pay nothing included">
              <dt>Last 12 months yield</dt>
              <dd className="tabular-nums">
                {formatPercent(totals.trailing12mYieldPct, { decimals: 2 })}
              </dd>
            </div>
            <div title="Expected dividends for a year ÷ what you paid for your holdings (your purchase cost, not today's value)">
              <dt>Yield on cost</dt>
              <dd className="tabular-nums">
                {yieldOnCostPct !== null ? formatPercent(yieldOnCostPct, { decimals: 2 }) : '—'}
              </dd>
            </div>
            <div>
              <dt>Last 12 months, a month</dt>
              <dd className="tabular-nums">{maskOrFormat(totals.trailingMonthlyAvg)}</dd>
            </div>
          </dl>

          {analytics.yieldChanges.length > 0 && (
            <button
              type="button"
              className={`${styles.pillBtn} ${styles.changesBtn}`}
              onClick={() => setChangesOpen(true)}
            >
              Why the yield changed
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          )}
          <Modal
            open={changesOpen}
            onClose={() => setChangesOpen(false)}
            title="Why the yield changed"
            drawer
          >
            <YieldChanges
              changes={analytics.yieldChanges}
              totals={totals}
              format={maskOrFormat}
              holdingHref={(symbol) => holdingHref({ symbol, rawTicker: symbol })}
            />
          </Modal>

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
                    {maskOrFormat(totals.expectedNextYear / 12)} of {maskOrFormat(monthlyGoal)} (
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
      )}

      {isAllTime && analytics.yearlyBreakdown.length > 0 && (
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
                    {formatPayoutCount(yr.count)} · avg{' '}
                    {maskOrFormat(yr.monthlyAverage)} per paying month
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {isExpected && (curMonth || nxtMonth) && (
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
            {[
              curMonth &&
                `${curMonth.shortMonth}: ${maskOrFormat(curMonth.totalReceived)} received, ${maskOrFormat(
                  curMonth.totalRemaining
                )} to come`,
              nxtMonth && `${nxtMonth.shortMonth}: ${maskOrFormat(nxtMonth.totalExpected)} expected`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {visibleUpcomingItems.length === 0 ? (
            <EmptyState
              title="Nothing to show"
              description={`No dividends with this status for ${[curMonth, nxtMonth]
                .filter(Boolean)
                .map((month) => month.shortMonth)
                .join(' or ')}.`}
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
                  details={(item.accounts || []).map((a) => ({
                    key: a.key,
                    label: a.accountName,
                    sub: [
                      brokerageLabel(a.brokerageName),
                      a.quantity ? `${Number(a.quantity.toFixed(4))} shares` : null,
                    ]
                      .filter(Boolean)
                      .join(' · '),
                    value: `${item.status !== 'Received' ? '~' : ''}${maskOrFormat(a.amount)}`,
                  }))}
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
      )}

      {(!isYear || listedSymbols.length > 0) && (
        <section className={styles.listSection} aria-labelledby="dividends-symbols">
          <SectionHeading id="dividends-symbols" title={`By holding (${listedSymbols.length})`} />
          {listedSymbols.length === 0 ? (
            <EmptyState
              title="No dividend holdings yet"
              description="Sync Wealthsimple or Questrade, or import an activity CSV with dividend transactions."
            />
          ) : (
            <ul className={styles.list}>
              {limitTo(listedSymbols, 'symbols', SYMBOL_PREVIEW).map((item) => (
                <SymbolRow
                  key={item.symbol}
                  ticker={item.rawTicker}
                  symbol={item.symbol}
                  assetType={item.assetType}
                  href={item.currentlyHeld ? holdingHref(item) : null}
                  badge={!item.currentlyHeld && <Badge tone="amber">Sold</Badge>}
                  sub={
                    isYear
                      ? formatPayoutCount(item.count)
                      : [
                          item.cadence !== '—' ? item.cadence : null,
                          item.impliedYieldPct > 0
                            ? `${formatPercent(item.impliedYieldPct, { decimals: 2 })} yield`
                            : null,
                          item.marketValueDisplay > 0
                            ? `${maskOrFormat(item.marketValueDisplay)} held`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                  }
                  value={
                    isYear
                      ? maskOrFormat(item.total)
                      : item.expectedAnnual > 0
                        ? `${maskOrFormat(item.expectedAnnual)}/yr`
                        : '—'
                  }
                  positive={isYear || item.expectedAnnual > 0}
                  valueSub={
                    isAllTime
                      ? `${maskOrFormat(item.lifetimeTotal)} earned${
                          item.payoutCount ? ` · ${formatPayoutCount(item.payoutCount)}` : ''
                        }`
                      : null
                  }
                />
              ))}
            </ul>
          )}
          <ShowAllButton
            total={listedSymbols.length}
            limit={SYMBOL_PREVIEW}
            open={Boolean(expanded.symbols)}
            onToggle={() => toggleExpanded('symbols')}
          />
        </section>
      )}

      {!isExpected && !(isYear && earned.payouts.length === 0) && (
        <section className={styles.listSection} aria-labelledby="dividends-payouts">
          <SectionHeading
            id="dividends-payouts"
            title={`Payout history (${earned.payouts.length})`}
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
                  sub={`${formatShortDate(p.date)} · ${p.accountName} · ${brokerageLabel(p.brokerageName)}`}
                  value={`+${maskOrFormat(p.displayAmount)}`}
                  positive
                  valueSub={
                    // The US-dollar amount under a CAD total; in USD nothing says CAD
                    displayCurrency === 'CAD' && p.nativeCurrency !== 'CAD' && !hideBalances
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
      )}
    </div>
    </SideRailLayout>
  );
}
