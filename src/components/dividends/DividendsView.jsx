'use client';

import { useMemo, useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { Badge } from '@/components/common/Badge';
import { Card } from '@/components/common/Card';
import { EmptyState } from '@/components/common/EmptyState';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { formatCurrency, formatPercent, formatShortDate } from '@/utils/format';
import styles from './DividendsView.module.css';

export function DividendsView({
  transactions = [],
  holdings = [],
  fxRate = null,
  isSample = false,
}) {
  const { displayCurrency, setDisplayCurrency } = usePreferences();
  const [hideBalances, setHideBalances] = useState(false);
  const [chartPeriod, setChartPeriod] = useState('12M');
  const [hoverIdx, setHoverIdx] = useState(null);

  const analytics = useMemo(
    () =>
      buildDividendAnalytics({
        transactions,
        holdings,
        fxRate,
        displayCurrency,
      }),
    [transactions, holdings, fxRate, displayCurrency]
  );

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

  return (
    <div className={styles.page}>
      {/* Top Bar */}
      <header className={styles.topBar}>
        <div className={styles.titleGroup}>
          <h1 className={styles.eyebrow}>Dividends & Income</h1>
          {isSample && <Badge tone="amber">Sample Preview</Badge>}
        </div>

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
      </header>

      {/* Wealthsimple Centered Total Dividend Hero */}
      <section className={styles.hero} aria-label="Total dividends earned">
        <div className={styles.heroAmountRow}>
          <span className={`${styles.heroAmount} tabular-nums`}>
            {maskOrFormat(analytics.totals.totalEarned)}
          </span>
          <button
            type="button"
            className={styles.privacyBtn}
            onClick={() => setHideBalances((prev) => !prev)}
            aria-label={hideBalances ? 'Show dividend amounts' : 'Hide dividend amounts'}
          >
            {hideBalances ? <Eye size={20} /> : <EyeOff size={20} />}
          </button>
        </div>
        <p className={styles.heroSub}>
          Total dividends earned so far ({displayCurrency}) ·{' '}
          {analytics.totals.totalPayoutCount} payouts recorded
        </p>
      </section>

      {/* 3-Up KPI Summary Tiles */}
      <section className={styles.kpiGrid} aria-label="Dividend metrics">
        <div className={styles.kpiTile}>
          <span className={styles.kpiLabel}>
            Earned in {analytics.currentYear} (YTD)
          </span>
          <span className={`${styles.kpiValue} tabular-nums`}>
            {maskOrFormat(analytics.totals.totalEarnedYtd)}
          </span>
          <span className={`${styles.kpiFoot} tabular-nums`}>
            Trailing 12M avg: {maskOrFormat(analytics.totals.trailingMonthlyAvg)} / mo
          </span>
        </div>

        <div className={`${styles.kpiTile} ${styles.kpiTileHighlight}`}>
          <span className={styles.kpiLabel}>
            Expected in {analytics.nextYear} (Est.)
          </span>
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
            Across {analytics.totals.payingHoldingsCount} active dividend{' '}
            {analytics.totals.payingHoldingsCount === 1 ? 'holding' : 'holdings'}
          </span>
        </div>
      </section>

      {/* Monthly & Yearly Dividend Bar Chart */}
      <Card
        title={
          chartPeriod === 'YEARLY'
            ? 'Dividends Earned Per Year'
            : chartPeriod === '12M'
              ? 'Dividends Earned Per Month (Last 12 Months)'
              : `Dividends Earned Per Month (${chartPeriod})`
        }
        subtitle={
          activeBar
            ? `${activeBar.sub}: ${maskOrFormat(activeBar.amount)}`
            : `Period total: ${maskOrFormat(periodTotal)}`
        }
        actions={
          <div className={styles.periodPills} role="group" aria-label="Dividend chart period">
            <button
              type="button"
              className={`${styles.pill} ${chartPeriod === '12M' ? styles.pillActive : ''}`}
              onClick={() => {
                setChartPeriod('12M');
                setHoverIdx(null);
              }}
            >
              Last 12M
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
              By Year
            </button>
          </div>
        }
      >
        {analytics.totals.totalPayoutCount === 0 ? (
          <EmptyState
            title="No dividend payouts recorded yet"
            description="Sync Wealthsimple or Questrade, or import an activity CSV containing dividend transactions."
          />
        ) : (
          <div className={styles.barChartWrap}>
            <div className={styles.barsRow}>
              {chartSeries.map((item, idx) => {
                const heightPct = item.amount > 0 ? Math.max(6, (item.amount / maxBar) * 100) : 2;
                const isHovered = hoverIdx === idx;
                return (
                  <div
                    key={item.key}
                    className={styles.barCol}
                    onMouseEnter={() => setHoverIdx(idx)}
                    onMouseLeave={() => setHoverIdx(null)}
                  >
                    <span className={`${styles.barAmount} tabular-nums`}>
                      {item.amount > 0
                        ? hideBalances
                          ? '••'
                          : formatCurrency(item.amount, displayCurrency, {
                              compact: item.amount >= 1000,
                              decimals: item.amount >= 100 ? 0 : 2,
                            })
                        : ''}
                    </span>
                    <div className={styles.barTrack}>
                      <div
                        className={`${styles.barFill} ${
                          item.amount === 0 ? styles.barFillZero : ''
                        } ${isHovered ? styles.barFillActive : ''}`}
                        style={{ height: `${heightPct}%` }}
                      />
                    </div>
                    <span className={styles.barLabel}>{item.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      {/* Yearly Summary Cards if multiple years or YTD summary */}
      {analytics.yearlyBreakdown.length > 0 && (
        <section className={styles.yearSummarySection} aria-label="Yearly dividend totals">
          <h2 className={styles.sectionHeading}>Yearly Summary</h2>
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
                  Avg {maskOrFormat(yr.monthlyAverage)} / active month ({yr.monthsWithPayouts}{' '}
                  {yr.monthsWithPayouts === 1 ? 'month' : 'months'})
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Split Grid: Expected Next Year by Holding | Earned So Far by Symbol */}
      <div className={styles.twoColGrid}>
        <Card
          title={`Expected ${analytics.nextYear} Dividends by Holding`}
          subtitle="Projected from your currently held shares and observed payout cadence"
        >
          {analytics.projectedBySymbol.length === 0 ? (
            <EmptyState
              title="No forward dividend projections yet"
              description="Projections appear automatically for active holdings that have paid at least one dividend in the past 12 months."
            />
          ) : (
            <div className={styles.wsList}>
              {analytics.projectedBySymbol.map((item) => (
                <div key={item.symbol} className={styles.wsRow}>
                  <div className={styles.wsRowLeft}>
                    <InstrumentLogo
                      symbol={item.rawTicker || item.symbol}
                      assetType={item.assetType}
                      securityName={item.symbol}
                      size={38}
                      className={styles.symbolAvatar}
                    />
                    <div>
                      <div className={styles.symbolLine}>
                        <span className={styles.symbolText}>{item.symbol}</span>
                        <Badge tone="neutral">{item.cadence}</Badge>
                      </div>
                      <div className={`${styles.subMeta} tabular-nums`}>
                        Value {maskOrFormat(item.marketValueDisplay)} · Yield{' '}
                        {formatPercent(item.impliedYieldPct, { decimals: 2 })}
                      </div>
                    </div>
                  </div>
                  <div className={styles.wsRowRight}>
                    <span className={`${styles.expectedAmt} tabular-nums`}>
                      {maskOrFormat(item.expectedAnnual)}/yr
                    </span>
                    <span className={`${styles.subMeta} tabular-nums`}>
                      ~{maskOrFormat(item.expectedMonthlyAvg)}/mo
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card
          title="Total Earned by Symbol"
          subtitle="Cumulative dividends received across all accounts"
        >
          {analytics.topLifetimeSymbols.length === 0 ? (
            <EmptyState
              title="No dividend history"
              description="Dividend history by symbol will appear once payouts are synced."
            />
          ) : (
            <div className={styles.wsList}>
              {analytics.topLifetimeSymbols.map((item) => (
                <div key={item.symbol} className={styles.wsRow}>
                  <div className={styles.wsRowLeft}>
                    <InstrumentLogo
                      symbol={item.rawTicker || item.symbol}
                      assetType={item.assetType}
                      securityName={item.symbol}
                      size={38}
                      className={styles.symbolAvatar}
                    />
                    <div>
                      <div className={styles.symbolLine}>
                        <span className={styles.symbolText}>{item.symbol}</span>
                        {!item.currentlyHeld && <Badge tone="amber">Sold</Badge>}
                      </div>
                      <div className={styles.subMeta}>
                        {item.count} {item.count === 1 ? 'payout' : 'payouts'} · Last{' '}
                        {formatShortDate(item.lastDate)}
                      </div>
                    </div>
                  </div>
                  <div className={styles.wsRowRight}>
                    <span className={`${styles.earnedAmt} tabular-nums`}>
                      +{maskOrFormat(item.total)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* Recent Dividend Payouts Log */}
      <Card
        title="Recent Dividend Payouts"
        subtitle={`Latest ${Math.min(analytics.payouts.length, 20)} of ${analytics.payouts.length} dividend transactions`}
      >
        {analytics.payouts.length === 0 ? (
          <EmptyState
            title="No payouts yet"
            description="Recorded dividend payouts will appear here chronologically."
          />
        ) : (
          <div className={styles.wsList}>
            {analytics.payouts.slice(0, 20).map((p) => (
              <div key={p.id} className={styles.wsRow}>
                <div className={styles.wsRowLeft}>
                  <InstrumentLogo
                    symbol={p.rawTicker || p.symbol}
                    assetType={p.assetType}
                    securityName={p.symbol}
                    size={38}
                    className={styles.symbolAvatar}
                  />
                  <div>
                    <div className={styles.symbolText}>{p.symbol}</div>
                    <div className={styles.subMeta}>
                      {formatShortDate(p.date)} · {p.brokerageName} ({p.accountName})
                    </div>
                  </div>
                </div>
                <div className={styles.wsRowRight}>
                  <span className={`${styles.expectedAmt} tabular-nums`}>
                    +{maskOrFormat(p.displayAmount)}
                  </span>
                  {p.nativeCurrency !== displayCurrency && !hideBalances && (
                    <span className={`${styles.subMeta} tabular-nums`}>
                      {formatCurrency(p.nativeAmount, p.nativeCurrency)} {p.nativeCurrency}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
