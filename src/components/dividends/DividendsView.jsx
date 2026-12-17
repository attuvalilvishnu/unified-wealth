'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Download, Eye, EyeOff } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { convertCurrency } from '@/lib/portfolio/calculator';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { formatCurrency, formatPercent, formatShortDate } from '@/utils/format';
import styles from './DividendsView.module.css';

export function DividendsView({
  transactions = [],
  holdings = [],
  fxRate = null,
  isSample = false,
}) {
  const { displayCurrency, setDisplayCurrency, hideBalances, toggleHideBalances } =
    usePreferences();
  const [monthlyGoal, setMonthlyGoal] = useState(() => {
    if (typeof window === 'undefined') return 150;
    const raw = window.localStorage.getItem('uw_dividend_goal_monthly');
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 150;
  });
  const [editingGoal, setEditingGoal] = useState(false);
  const [goalDraft, setGoalDraft] = useState('');
  const [brokerFilter, setBrokerFilter] = useState('ALL');
  const [activeTab, setActiveTab] = useState('overview');
  const [chartPeriod, setChartPeriod] = useState('12M');
  const [hoverIdx, setHoverIdx] = useState(null);
  const [collapsed, setCollapsed] = useState({});
  const [upcomingScope, setUpcomingScope] = useState('BOTH');
  const [upcomingStatusFilter, setUpcomingStatusFilter] = useState('UPCOMING');
  const [showAllPayouts, setShowAllPayouts] = useState(false);
  const [payoutSearch, setPayoutSearch] = useState('');
  const [payoutSortBy, setPayoutSortBy] = useState('date');
  const [payoutSortDir, setPayoutSortDir] = useState('desc');

  const toggleCard = (key) =>
    setCollapsed((prev) => ({ ...prev, [key]: !prev[key] }));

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
    if (hideBalances) return '$••••••';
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
          sub: `${y.count} payouts · avg ${formatCurrency(y.monthlyAverage, displayCurrency)}/mo`,
        }));
    }
    if (chartPeriod === '12M') {
      return analytics.trailing12Months.map((m) => ({
        key: m.key,
        label: m.label,
        amount: m.amount,
        sub: m.key,
      }));
    }
    const yearSeries = analytics.monthlyByYear[Number(chartPeriod)] || [];
    return yearSeries.map((m) => ({
      key: m.key,
      label: m.label,
      amount: m.amount,
      sub: `${m.label} ${m.year}`,
    }));
  }, [analytics, chartPeriod, displayCurrency]);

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

  const upcomingPreview = useMemo(
    () =>
      combinedUpcoming
        .filter((i) => i.status !== 'Received')
        .slice(0, 6),
    [combinedUpcoming]
  );

  const visibleUpcomingItems = useMemo(() => {
    const base =
      upcomingScope === 'CURRENT'
        ? curMonth?.items || []
        : upcomingScope === 'NEXT'
        ? nxtMonth?.items || []
        : combinedUpcoming;
    if (upcomingStatusFilter === 'ALL') return base;
    return base.filter((i) => i.status.toUpperCase() === upcomingStatusFilter);
  }, [upcomingScope, upcomingStatusFilter, curMonth, nxtMonth, combinedUpcoming]);

  const statusTone = (status) =>
    status === 'Received' ? 'emerald' : status === 'Upcoming' ? 'blue' : 'amber';

  return (
    <div className={styles.page}>
      {/* Top Bar */}
      <header className={styles.topBar}>
        <div className={styles.titleGroup}>
          <h1 className={styles.eyebrow}>Dividends & Income</h1>
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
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
          <div className={styles.currencySwitch} role="group" aria-label="Display currency">
            {['CAD', 'USD'].map((curr) => (
              <button
                key={curr}
                type="button"
                className={`${styles.currencyBtn} ${
                  displayCurrency === curr ? styles.currencyBtnActive : ''
                }`}
                onClick={() => setDisplayCurrency(curr)}
              >
                {curr}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Compact 4-Up KPI Bar */}
      <section className={styles.kpiGrid} aria-label="Dividend metrics">
        <div className={styles.kpiTile}>
          <span className={styles.kpiLabel}>Total Earned (All-Time)</span>
          <span className={`${styles.kpiValue} tabular-nums`}>
            {maskOrFormat(analytics.totals.totalEarned)}
          </span>
          <span className={styles.kpiFoot}>
            {analytics.totals.totalPayoutCount} payouts recorded
          </span>
        </div>

        <div className={styles.kpiTile}>
          <span className={styles.kpiLabel}>Earned in {analytics.currentYear} (YTD)</span>
          <span className={`${styles.kpiValue} tabular-nums`}>
            {maskOrFormat(analytics.totals.totalEarnedYtd)}
          </span>
          <span className={`${styles.kpiFoot} tabular-nums`}>
            Trailing 12M avg: {maskOrFormat(analytics.totals.trailingMonthlyAvg)} / mo
          </span>
        </div>

        <div className={`${styles.kpiTile} ${styles.kpiTileHighlight}`}>
          <span className={styles.kpiLabel}>Expected in {analytics.nextYear} (Est.)</span>
          <span className={`${styles.kpiValue} ${styles.greenText} tabular-nums`}>
            {maskOrFormat(analytics.totals.expectedNextYear)}
          </span>
          <span className={`${styles.kpiFoot} tabular-nums`}>
            ~{maskOrFormat(analytics.totals.expectedNextYearMonthly)} / month projected
          </span>
        </div>

        <div className={styles.kpiTile}>
          <span className={styles.kpiLabel}>Forward Portfolio Yield</span>
          <span className={`${styles.kpiValue} tabular-nums`}>
            {formatPercent(analytics.totals.portfolioForwardYieldPct, { decimals: 2 })}
          </span>
          <span className={styles.kpiFoot}>
            {yieldOnCostPct !== null
              ? `YoC: ${formatPercent(yieldOnCostPct, { decimals: 2 })} · `
              : ''}
            {analytics.totals.payingHoldingsCount} paying{' '}
            {analytics.totals.payingHoldingsCount === 1 ? 'holding' : 'holdings'}
          </span>
        </div>
      </section>

      {/* Monthly Dividend Goal Progress */}
      <section className={styles.goalCard} aria-label="Monthly dividend goal">
        <div className={styles.goalHeader}>
          <span className={styles.goalTitle}>
            Monthly Dividend Goal (Projected)
          </span>
          <div className={styles.goalMeta}>
            <span className="tabular-nums">
              {maskOrFormat(analytics.totals.expectedNextYearMonthly)} /{' '}
              {maskOrFormat(monthlyGoal)} ({goalProgressPct.toFixed(1)}%)
            </span>
            {editingGoal ? (
              <form onSubmit={saveGoal} style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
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
                <button type="submit" className={styles.goalEditBtn}>
                  Save
                </button>
                <button
                  type="button"
                  className={styles.goalEditBtn}
                  onClick={() => setEditingGoal(false)}
                >
                  Cancel
                </button>
              </form>
            ) : (
              <button
                type="button"
                className={styles.goalEditBtn}
                onClick={() => {
                  setGoalDraft(String(monthlyGoal));
                  setEditingGoal(true);
                }}
              >
                Edit Goal
              </button>
            )}
          </div>
        </div>
        <div className={styles.goalTrack}>
          <div className={styles.goalFill} style={{ width: `${goalProgressPct}%` }} />
        </div>
      </section>

      {/* View Tabs */}
      <div className={styles.viewTabs} role="tablist" aria-label="Dividend views">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          className={`${styles.viewTab} ${activeTab === 'overview' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('overview')}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'upcoming'}
          className={`${styles.viewTab} ${activeTab === 'upcoming' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('upcoming')}
        >
          Upcoming ({combinedUpcoming.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'symbols'}
          className={`${styles.viewTab} ${activeTab === 'symbols' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('symbols')}
        >
          By Symbol ({unifiedSymbols.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'history'}
          className={`${styles.viewTab} ${activeTab === 'history' ? styles.viewTabActive : ''}`}
          onClick={() => setActiveTab('history')}
        >
          Payout History ({analytics.payouts.length})
        </button>
      </div>

      {/* TAB 1: OVERVIEW */}
      {activeTab === 'overview' && (
          <div className={styles.overviewGrid}>
            <div className={styles.overviewLeftCol}>
            <Card
              title={
                chartPeriod === 'YEARLY'
                  ? 'Dividends Earned Per Year'
                  : chartPeriod === '12M'
                  ? 'Dividends Per Month (Last 12 Months)'
                  : `Dividends Per Month (${chartPeriod})`
              }
              subtitle={
                activeBar
                  ? `${activeBar.sub}: ${maskOrFormat(activeBar.amount)}`
                  : `Period total: ${maskOrFormat(periodTotal)}`
              }
              actions={
                <div className={styles.cardActionsRow}>
                  <div className={styles.periodPills} role="group" aria-label="Dividend chart period">
                    <button
                      type="button"
                      className={`${styles.pill} ${chartPeriod === '12M' ? styles.pillActive : ''}`}
                      onClick={() => {
                        setChartPeriod('12M');
                        setHoverIdx(null);
                      }}
                    >
                      12M
                    </button>
                    {analytics.availableYears.map((yr) => (
                      <button
                        key={yr}
                        type="button"
                        className={`${styles.pill} ${
                          chartPeriod === String(yr) ? styles.pillActive : ''
                        }`}
                        onClick={() => {
                          setChartPeriod(String(yr));
                          setHoverIdx(null);
                        }}
                      >
                        {yr}
                      </button>
                    ))}
                    <button
                      type="button"
                      className={`${styles.pill} ${chartPeriod === 'YEARLY' ? styles.pillActive : ''}`}
                      onClick={() => {
                        setChartPeriod('YEARLY');
                        setHoverIdx(null);
                      }}
                    >
                      Yearly
                    </button>
                  </div>
                  <button
                    type="button"
                    className={styles.collapseIconBtn}
                    aria-expanded={!collapsed.chart}
                    aria-label={`${collapsed.chart ? 'Expand' : 'Collapse'} dividend chart`}
                    onClick={() => toggleCard('chart')}
                  >
                    {collapsed.chart ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                  </button>
                </div>
              }
            >
              {!collapsed.chart &&
                (analytics.totals.totalPayoutCount === 0 ? (
                  <EmptyState
                    title="No dividends recorded yet"
                    description="Sync Wealthsimple or Questrade, or import an activity CSV containing dividend transactions."
                  />
                ) : (
                  <div className={styles.barChartWrap}>
                    <div
                      className={styles.barsRow}
                      role="img"
                      aria-label="Dividend income bar chart"
                    >
                      {chartSeries.map((d, idx) => {
                        const heightPct = d.amount > 0 ? Math.max((d.amount / maxBar) * 100, 4) : 0;
                        const isHovered = hoverIdx === idx;
                        return (
                          <div
                            key={d.key}
                            className={styles.barCol}
                            onMouseEnter={() => setHoverIdx(idx)}
                            onMouseLeave={() => setHoverIdx(null)}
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
                                className={`${styles.barFill} ${
                                  d.amount === 0 ? styles.barFillZero : ''
                                } ${isHovered ? styles.barFillActive : ''}`}
                                style={{ height: `${heightPct}%` }}
                              />
                            </div>
                            <span className={styles.barLabel}>{d.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
            </Card>

            {analytics.yearlyBreakdown.length > 0 && (
              <Card
                title="Yearly Summary"
                subtitle="Annual dividend totals & active monthly averages"
              >
                <div className={styles.yearCardsGrid}>
                  {analytics.yearlyBreakdown.map((yr) => (
                    <div key={yr.year} className={styles.yearCard}>
                      <div className={styles.yearCardTop}>
                        <span className={styles.yearTitle}>{yr.year}</span>
                        <Badge tone="emerald">{yr.count} payouts</Badge>
                      </div>
                      <span className={`${styles.yearTotal} tabular-nums`}>
                        {maskOrFormat(yr.total)}
                      </span>
                      <span className={`${styles.yearMeta} tabular-nums`}>
                        Avg {maskOrFormat(yr.monthlyAverage)} / active mo ({yr.monthsWithPayouts}{' '}
                        {yr.monthsWithPayouts === 1 ? 'mo' : 'mos'})
                      </span>
                    </div>
                  ))}
                </div>
              </Card>
            )}
            </div>

            <Card
              title="Next Upcoming Payouts"
              subtitle={`${curMonth?.shortMonth || 'Current'}: ${maskOrFormat(
                curMonth?.totalRemaining || 0
              )} left · ${nxtMonth?.shortMonth || 'Next'}: ${maskOrFormat(
                nxtMonth?.totalExpected || 0
              )}`}
              actions={
                <button
                  type="button"
                  className={styles.viewAllBtn}
                  onClick={() => setActiveTab('upcoming')}
                >
                  View all ({combinedUpcoming.length}) →
                </button>
              }
            >
              {upcomingPreview.length === 0 ? (
                <EmptyState
                  title="All caught up"
                  description="No remaining upcoming dividends for this window."
                />
              ) : (
                <div className={styles.wsList}>
                  {upcomingPreview.map((item) => (
                    <div key={`prev-${item.monthKey}-${item.symbol}`} className={styles.wsRow}>
                      <div className={styles.wsRowLeft}>
                        <InstrumentLogo
                          symbol={item.rawTicker || item.symbol}
                          assetType={item.assetType}
                          size={30}
                        />
                        <div>
                          <div className={styles.symbolLine}>
                            <span className={styles.symbolText}>{item.symbol}</span>
                            <Badge tone={statusTone(item.status)} dot>
                              {item.status}
                            </Badge>
                          </div>
                          <div className={styles.subMeta}>
                            ~{formatShortDate(item.estimatedDate)} · {item.cadence}
                          </div>
                        </div>
                      </div>
                      <div className={styles.wsRowRight}>
                        <span className={`${styles.expectedAmt} tabular-nums`}>
                          {maskOrFormat(item.estimatedAmount)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
      )}

      {/* TAB 2: UPCOMING DIVIDENDS */}
      {activeTab === 'upcoming' && (
        <Card
          title="Upcoming Dividends (Current & Next Month)"
          subtitle={`${curMonth?.shortMonth || 'Current'}: ${maskOrFormat(
            curMonth?.totalExpected || 0
          )} (Received ${maskOrFormat(curMonth?.totalReceived || 0)} · Rem. ${maskOrFormat(
            curMonth?.totalRemaining || 0
          )}) · ${nxtMonth?.shortMonth || 'Next'}: ${maskOrFormat(nxtMonth?.totalExpected || 0)}`}
          actions={
            <FilterPillDropdown
              prefix="Month:"
              ariaLabel="Upcoming dividends month filter"
              value={upcomingScope}
              options={[
                { value: 'BOTH', label: 'Current & Next' },
                { value: 'CURRENT', label: curMonth?.shortMonth || 'Current Month' },
                { value: 'NEXT', label: nxtMonth?.shortMonth || 'Next Month' },
              ]}
              onChange={setUpcomingScope}
            />
          }
        >
          <div className={styles.statusPills} role="group" aria-label="Filter upcoming by status">
            {[
              { key: 'ALL', label: 'All' },
              { key: 'UPCOMING', label: 'Upcoming' },
              { key: 'PENDING', label: 'Pending' },
              { key: 'RECEIVED', label: 'Received' },
            ].map((s) => (
              <button
                key={s.key}
                type="button"
                className={`${styles.pill} ${
                  upcomingStatusFilter === s.key ? styles.pillActive : ''
                }`}
                onClick={() => setUpcomingStatusFilter(s.key)}
              >
                {s.label}
              </button>
            ))}
          </div>

          {visibleUpcomingItems.length === 0 ? (
            <EmptyState
              title="No matching dividends"
              description="No payouts match the selected month and status filter."
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Symbol</th>
                    {upcomingScope === 'BOTH' && <th>Month</th>}
                    <th>Cadence</th>
                    <th>Est. / Payout Date</th>
                    <th className={styles.numCol}>Amount ({displayCurrency})</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleUpcomingItems.map((item) => (
                    <tr key={`up-${item.monthKey}-${item.symbol}`}>
                      <td>
                        <div className={styles.symbolCell}>
                          <InstrumentLogo
                            symbol={item.rawTicker || item.symbol}
                            assetType={item.assetType}
                            size={24}
                          />
                          <strong>{item.symbol}</strong>
                        </div>
                      </td>
                      {upcomingScope === 'BOTH' && (
                        <td className="tabular-nums">{item.monthLabel}</td>
                      )}
                      <td>
                        <Badge tone="blue">{item.cadence}</Badge>
                      </td>
                      <td className="tabular-nums">
                        {item.status !== 'Received' ? '~' : ''}
                        {formatShortDate(item.estimatedDate)}
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        <strong>{maskOrFormat(item.estimatedAmount)}</strong>
                      </td>
                      <td>
                        <Badge tone={statusTone(item.status)} dot>
                          {item.status}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 3: UNIFIED BY SYMBOL */}
      {activeTab === 'symbols' && (
        <Card
          title="Dividends by Symbol"
          subtitle={`Combined forward ${analytics.nextYear} estimates and lifetime earned across ${unifiedSymbols.length} symbols`}
        >
          {unifiedSymbols.length === 0 ? (
            <EmptyState
              title="No dividend symbols yet"
              description="Sync Wealthsimple or Questrade, or import an activity CSV with dividend transactions."
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Symbol</th>
                    <th>Cadence</th>
                    <th className={styles.numCol}>Position Value</th>
                    <th className={styles.numCol}>Yield</th>
                    <th className={styles.numCol}>Est. {analytics.nextYear}</th>
                    <th className={styles.numCol}>Lifetime Earned</th>
                    <th className={styles.numCol}>Payouts</th>
                  </tr>
                </thead>
                <tbody>
                  {unifiedSymbols.map((item) => (
                    <tr key={`sym-${item.symbol}`}>
                      <td>
                        <div className={styles.symbolCell}>
                          <InstrumentLogo
                            symbol={item.rawTicker || item.symbol}
                            assetType={item.assetType}
                            size={24}
                          />
                          <strong>{item.symbol}</strong>
                          {!item.currentlyHeld && <Badge tone="amber">Sold</Badge>}
                        </div>
                      </td>
                      <td>
                        <Badge tone={item.cadence === '—' ? 'neutral' : 'blue'}>
                          {item.cadence}
                        </Badge>
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        {item.marketValueDisplay > 0 ? maskOrFormat(item.marketValueDisplay) : '—'}
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        {item.impliedYieldPct > 0
                          ? formatPercent(item.impliedYieldPct, { decimals: 2 })
                          : '—'}
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        {item.expectedAnnual > 0 ? (
                          <span className={styles.greenText}>
                            <strong>{maskOrFormat(item.expectedAnnual)}</strong>/yr
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        <strong>+{maskOrFormat(item.lifetimeTotal)}</strong>
                      </td>
                      <td className={`${styles.numCol} tabular-nums`}>
                        {item.payoutCount || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TAB 4: PAYOUT HISTORY */}
      {activeTab === 'history' && (() => {
        const q = payoutSearch.trim().toLowerCase();
        const filteredPayouts = (q
          ? analytics.payouts.filter(
              (p) =>
                String(p.symbol || '').toLowerCase().includes(q) ||
                String(p.brokerageName || '').toLowerCase().includes(q) ||
                String(p.accountName || '').toLowerCase().includes(q) ||
                String(p.date || '').toLowerCase().includes(q)
            )
          : [...analytics.payouts]
        ).sort((a, b) => {
          const dir = payoutSortDir === 'asc' ? 1 : -1;
          if (payoutSortBy === 'amount') {
            return (Number(a.displayAmount || 0) - Number(b.displayAmount || 0)) * dir;
          }
          if (payoutSortBy === 'symbol') {
            return String(a.symbol || '').localeCompare(String(b.symbol || '')) * dir;
          }
          if (payoutSortBy === 'brokerage') {
            return String(a.brokerageName || '').localeCompare(String(b.brokerageName || '')) * dir;
          }
          if (payoutSortBy === 'account') {
            return String(a.accountName || '').localeCompare(String(b.accountName || '')) * dir;
          }
          return String(a.date || '').localeCompare(String(b.date || '')) * dir;
        });
        const togglePayoutSort = (col) => {
          if (payoutSortBy === col) {
            setPayoutSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
          } else {
            setPayoutSortBy(col);
            setPayoutSortDir(col === 'date' || col === 'amount' ? 'desc' : 'asc');
          }
        };
        const sortIndicator = (col) =>
          payoutSortBy === col ? (payoutSortDir === 'asc' ? ' ↑' : ' ↓') : '';
        const visiblePayouts = showAllPayouts ? filteredPayouts : filteredPayouts.slice(0, 25);

        const exportPayoutsCsv = () => {
          const header = ['Date', 'Symbol', 'Brokerage', 'Account', `Amount (${displayCurrency})`, 'Native Amount', 'Native Currency'];
          const rows = filteredPayouts.map((p) => [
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

        return (
        <Card
          title="Recent Dividend Payouts"
          subtitle={`Showing ${visiblePayouts.length} of ${filteredPayouts.length} dividend transactions`}
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <input
                type="search"
                value={payoutSearch}
                onChange={(e) => setPayoutSearch(e.target.value)}
                placeholder="Search symbol or account..."
                aria-label="Search dividend payouts"
                style={{
                  minHeight: 34,
                  padding: '0 10px',
                  borderRadius: 999,
                  border: '1px solid var(--border-subtle)',
                  background: 'var(--bg-surface-elevated)',
                  color: 'var(--text-primary)',
                  fontSize: 12,
                }}
              />
              {filteredPayouts.length > 0 && (
                <button
                  type="button"
                  className={styles.viewAllBtn}
                  onClick={exportPayoutsCsv}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                >
                  <Download size={13} />
                  <span>Export CSV</span>
                </button>
              )}
              {filteredPayouts.length > 25 && (
                <button
                  type="button"
                  className={styles.viewAllBtn}
                  onClick={() => setShowAllPayouts((p) => !p)}
                >
                  {showAllPayouts ? 'Show Latest 25' : `Show All (${filteredPayouts.length})`}
                </button>
              )}
            </div>
          }
        >
          {filteredPayouts.length === 0 ? (
            <EmptyState
              title="No payouts found"
              description={
                q
                  ? 'No dividend payouts match your search.'
                  : 'Recorded dividend payouts will appear here chronologically.'
              }
            />
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>
                      <button
                        type="button"
                        onClick={() => togglePayoutSort('date')}
                        style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                      >
                        Date{sortIndicator('date')}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        onClick={() => togglePayoutSort('symbol')}
                        style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                      >
                        Symbol{sortIndicator('symbol')}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        onClick={() => togglePayoutSort('brokerage')}
                        style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                      >
                        Brokerage{sortIndicator('brokerage')}
                      </button>
                    </th>
                    <th>
                      <button
                        type="button"
                        onClick={() => togglePayoutSort('account')}
                        style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                      >
                        Account{sortIndicator('account')}
                      </button>
                    </th>
                    <th className={styles.numCol}>
                      <button
                        type="button"
                        onClick={() => togglePayoutSort('amount')}
                        style={{ all: 'unset', cursor: 'pointer', fontWeight: 600 }}
                      >
                        Amount ({displayCurrency}){sortIndicator('amount')}
                      </button>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {visiblePayouts.map(
                    (p) => (
                      <tr key={p.id}>
                        <td className="tabular-nums">{formatShortDate(p.date)}</td>
                        <td>
                          <div className={styles.symbolCell}>
                            <InstrumentLogo
                              symbol={p.rawTicker || p.symbol}
                              assetType={p.assetType}
                              size={24}
                            />
                            <strong>{p.symbol}</strong>
                          </div>
                        </td>
                        <td>{p.brokerageName}</td>
                        <td>{p.accountName}</td>
                        <td className={`${styles.numCol} tabular-nums`}>
                          <span className={styles.greenText}>
                            <strong>+{maskOrFormat(p.displayAmount)}</strong>
                          </span>
                          {p.nativeCurrency !== displayCurrency && !hideBalances && (
                            <span className={styles.subMeta} style={{ marginLeft: 8 }}>
                              ({formatCurrency(p.nativeAmount, p.nativeCurrency)} {p.nativeCurrency})
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        );
      })()}
    </div>
  );
}
