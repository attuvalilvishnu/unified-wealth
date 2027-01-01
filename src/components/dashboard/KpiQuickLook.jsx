'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { InstrumentLogo } from '@/components/common/InstrumentLogo';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { ModalHeaderAction } from '@/components/common/Modal';
import { PositionLink } from '@/components/common/PositionLink';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { listBrokerages } from '@/lib/portfolio/brokerages';
import { combineSameInvestment, normalizeAssetClass } from '@/lib/portfolio/calculator';
import { EXPECTED_PERIOD } from '@/lib/portfolio/dividends';
import { cashSplitText, formatPercent, formatShortDate, formatSymbol } from '@/utils/format';
import rows from '@/components/charts/AllocationSliceDetails.module.css';
import styles from './KpiQuickLook.module.css';

// Rows listed in each part of a quick look
const TOP_HOLDINGS = 10;
const NEXT_PAYOUTS = 5;
const TOP_PAYERS = 5;

function Group({ title, children }) {
  return (
    <section className={rows.group} aria-label={title}>
      <h4 className={rows.heading}>{title}</h4>
      {children}
    </section>
  );
}

/** One line of a list: a logo (or a letter), a name with a line under it, an amount and a line under it. */
function Line({ ticker, assetType, name, sub, value, valueSub, icon }) {
  const body = (
    <>
      {ticker ? (
        <InstrumentLogo symbol={ticker} assetType={assetType} securityName={sub} size={32} />
      ) : (
        icon
      )}
      <span className={rows.text}>
        <span className={rows.label}>{name}</span>
        {sub && <span className={rows.sub}>{sub}</span>}
      </span>
      <span className={`${rows.values} tabular-nums`}>
        <span className={rows.value}>{value}</span>
        {valueSub && <span className={rows.sub}>{valueSub}</span>}
      </span>
    </>
  );
  return (
    <li>
      {ticker ? (
        <PositionLink ticker={ticker} className={rows.row}>
          {body}
        </PositionLink>
      ) : (
        <div className={rows.row}>{body}</div>
      )}
    </li>
  );
}

function Summary({ value, lines = [] }) {
  return (
    <div className={`${rows.summary} tabular-nums`}>
      <span className={rows.summaryValue}>{value}</span>
      {lines.filter(Boolean).map((line, i) => (
        <span key={i} className={i === 0 ? styles.lead : styles.line}>
          {line}
        </span>
      ))}
    </div>
  );
}

/** To the full page: in the drawer's header, beside its close button. */
function OpenPage({ href, label }) {
  return (
    <ModalHeaderAction>
      <Link
        href={href}
        className={styles.openPage}
        aria-label={`Open ${label}`}
        title={`Open ${label}`}
      >
        <span className={styles.openText}>Open {label}</span>
        <ChevronRight size={14} aria-hidden="true" />
      </Link>
    </ModalHeaderAction>
  );
}

const share = (value, total) =>
  formatPercent(total > 0 ? (value / total) * 100 : 0, { decimals: 1 });

/**
 * "Broker: All brokers" in the drawer's header, in the app's dropdown style; none with one broker.
 */
function BrokerFilter({ brokers, value, onChange }) {
  const { brokerageLabel } = usePreferences();
  if (brokers.length < 2) return null;
  return (
    <ModalHeaderAction>
      <FilterPillDropdown
        prefix="Broker:"
        ariaLabel="Broker"
        value={value}
        options={[
          { value: 'ALL', label: 'All brokers', shortLabel: 'All' },
          ...brokers.map((b) => ({ value: b, label: brokerageLabel(b) })),
        ]}
        onChange={onChange}
        align="right"
        isActive={value !== 'ALL'}
        compact
        phoneShort
      />
    </ModalHeaderAction>
  );
}

const sumBy = (items, key, amount) => {
  const map = new Map();
  for (const item of items) map.set(key(item), (map.get(key(item)) || 0) + amount(item));
  return map;
};

/**
 * One brokerage's dividends for the period shown: what its accounts were paid (or, for next year,
 * its share of each holding's expected dividend, by the shares it holds), its payouts to come and
 * its years.
 */
export function brokerDividends(dividends, period, broker) {
  const inBroker = (a) => a.brokerageName === broker;
  const payouts = (dividends.payouts || []).filter(inBroker);
  let payers;
  if (period === EXPECTED_PERIOD) {
    payers = (dividends.projectedBySymbol || [])
      .map((p) => {
        const mine = (p.accounts || []).filter(inBroker).reduce((n, a) => n + a.quantity, 0);
        return {
          symbol: p.symbol,
          total: p.quantity > 0 ? (p.expectedAnnual * mine) / p.quantity : 0,
        };
      })
      .filter((p) => p.total > 0);
  } else {
    const inPeriod = payouts.filter((p) => period === 'ALL' || p.date.startsWith(`${period}-`));
    payers = Array.from(
      sumBy(
        inPeriod,
        (p) => p.symbol,
        (p) => p.displayAmount,
      ),
      ([symbol, total]) => ({
        symbol,
        total,
      }),
    );
  }
  payers.sort((a, b) => b.total - a.total);
  const upcoming = [
    ...(dividends.upcomingThisMonth?.items || []),
    ...(dividends.upcomingNextMonth?.items || []),
  ]
    .map((i) => ({
      ...i,
      estimatedAmount: (i.accounts || []).filter(inBroker).reduce((n, a) => n + a.amount, 0),
    }))
    .filter((i) => i.estimatedAmount > 0);
  const years = Array.from(
    sumBy(
      payouts,
      (p) => Number(p.date.slice(0, 4)),
      (p) => p.displayAmount,
    ),
    ([year, total]) => ({ year, total }),
  ).sort((a, b) => b.year - a.year);
  return {
    total: payers.reduce((n, p) => n + p.total, 0),
    payers,
    upcoming,
    years,
  };
}

function InvestmentsLook({ summary, value, detail, note, money }) {
  const { brokerageLabel } = usePreferences();
  // One brokerage's holdings, or all of them
  const [broker, setBroker] = useState('ALL');
  const all = summary.holdings || [];
  const brokers = listBrokerages(all);
  const picked = broker === 'ALL' ? all : all.filter((h) => h.brokerageName === broker);
  const holdings = combineSameInvestment(picked).filter((h) => Number(h.marketValueDisplay) > 0);
  const invested = holdings.reduce((sum, h) => sum + Number(h.marketValueDisplay), 0);
  // Asset classes of the holdings shown, with how many different holdings each has
  const classMap = new Map();
  for (const h of holdings) {
    const label = normalizeAssetClass(h.assetType);
    const row = classMap.get(label) || { label, value: 0, count: 0 };
    row.value += Number(h.marketValueDisplay);
    row.count += 1;
    classMap.set(label, row);
  }
  const classes = [...classMap.values()].sort((a, b) => b.value - a.value);
  const brokerName = broker === 'ALL' ? null : brokerageLabel(broker);
  return (
    <>
      <BrokerFilter brokers={brokers} value={broker} onChange={setBroker} />
      <OpenPage href="/portfolio" label="Portfolio" />
      {brokerName ? (
        // The return is the whole portfolio's, so it is not shown for one brokerage
        <Summary
          value={money(invested)}
          lines={[`Invested at ${brokerName}`, `${share(invested, value)} of all your investments`]}
        />
      ) : (
        <Summary value={money(value)} lines={[detail, note]} />
      )}
      {holdings.length > 0 && (
        <Group
          title={`Top holdings (${Math.min(TOP_HOLDINGS, holdings.length)} of ${holdings.length})`}
        >
          <ul className={rows.list}>
            {holdings.slice(0, TOP_HOLDINGS).map((h) => (
              <Line
                key={`${h.ticker}|${h.currency}`}
                ticker={h.ticker}
                assetType={h.assetType}
                name={formatSymbol(h.ticker)}
                sub={h.securityName || h.name}
                value={money(h.marketValueDisplay)}
                valueSub={`${share(h.marketValueDisplay, invested)} of ${
                  brokerName ? brokerName : 'investments'
                }`}
              />
            ))}
          </ul>
        </Group>
      )}
      {classes.length > 1 && (
        <Group title="By asset class">
          <ul className={rows.list}>
            {classes.map((c) => (
              <Line
                key={c.label}
                name={c.label}
                sub={`${c.count} ${c.count === 1 ? 'holding' : 'holdings'}`}
                value={money(c.value)}
                valueSub={share(c.value, invested)}
              />
            ))}
          </ul>
        </Group>
      )}
    </>
  );
}

function DividendsLook({ dividends, period, periodLabel, periodDividends, detail, note, money }) {
  const { brokerageLabel } = usePreferences();
  const [broker, setBroker] = useState('ALL');
  const brokers = listBrokerages(dividends.payouts || []);
  const mine = broker === 'ALL' ? null : brokerDividends(dividends, period, broker);
  const total = mine ? mine.total : periodDividends.total;
  const upcoming = (
    mine
      ? mine.upcoming
      : [
          ...(dividends.upcomingThisMonth?.items || []),
          ...(dividends.upcomingNextMonth?.items || []),
        ]
  )
    .filter((i) => i.status === 'Upcoming')
    .sort((a, b) => a.estimatedDate.localeCompare(b.estimatedDate))
    .slice(0, NEXT_PAYOUTS);
  const payers = (mine ? mine.payers : periodDividends.payers || []).slice(0, TOP_PAYERS);
  const years = mine ? mine.years : dividends.yearlyBreakdown || [];
  const largestYear = Math.max(0, ...years.map((y) => y.total));
  return (
    <>
      <BrokerFilter brokers={brokers} value={broker} onChange={setBroker} />
      <OpenPage href="/dividends" label="Dividends" />
      <Summary
        value={money(total)}
        lines={
          mine
            ? [
                `${periodLabel} · ${brokerageLabel(broker)}`,
                `${share(total, periodDividends.total)} of all your dividends`,
              ]
            : [periodLabel, detail, note]
        }
      />
      {upcoming.length > 0 && (
        <Group title="Next payouts">
          <ul className={rows.list}>
            {upcoming.map((i) => (
              <Line
                key={`${i.symbol}|${i.estimatedDate}`}
                ticker={i.rawTicker || i.symbol}
                assetType={i.assetType}
                name={i.symbol}
                sub={`~${formatShortDate(i.estimatedDate)} · ${i.cadence || 'estimate'}`}
                value={`~${money(i.estimatedAmount)}`}
              />
            ))}
          </ul>
        </Group>
      )}
      {payers.length > 0 && (
        <Group title={`Top payers · ${periodLabel}`}>
          <ul className={rows.list}>
            {payers.map((p) => (
              <Line
                key={p.symbol}
                ticker={p.symbol}
                name={p.symbol}
                value={money(p.total)}
                valueSub={share(p.total, total)}
              />
            ))}
          </ul>
        </Group>
      )}
      {years.length > 0 && (
        <Group title="By year">
          <ul className={rows.list}>
            {years.map((y) => (
              <li key={y.year} className={`${rows.row} ${styles.yearRow} tabular-nums`}>
                <span className={rows.label}>{y.year}</span>
                <span className={styles.bar} aria-hidden="true">
                  <span
                    className={styles.barFill}
                    style={{
                      width: `${largestYear > 0 ? Math.max(3, (y.total / largestYear) * 100) : 0}%`,
                    }}
                  />
                </span>
                <span className={rows.value}>{money(y.total)}</span>
              </li>
            ))}
          </ul>
        </Group>
      )}
    </>
  );
}

function CashLook({ summary, money }) {
  const { brokerageLabel } = usePreferences();
  const [broker, setBroker] = useState('ALL');
  const { totals } = summary;
  const all = summary.allocations?.byAssetClass?.find((c) => c.label === 'Cash')?.parts || [];
  // A cash part's line under its name is its brokerage
  const brokers = listBrokerages(all.map((a) => ({ brokerageName: a.sub })));
  const accounts = broker === 'ALL' ? all : all.filter((a) => a.sub === broker);
  const allCash = totals.totalCashDisplay ?? 0;
  const cash = broker === 'ALL' ? allCash : accounts.reduce((n, a) => n + a.value, 0);
  return (
    <>
      <BrokerFilter brokers={brokers} value={broker} onChange={setBroker} />
      <OpenPage href="/accounts/cash" label="Cash" />
      <Summary
        value={money(cash)}
        lines={
          broker === 'ALL'
            ? [
                cashSplitText({
                  cadNative: totals.cashCadNative,
                  usdNative: totals.cashUsdNative,
                  displayCurrency: summary.displayCurrency,
                  usdToCad: summary.fxRate?.rate,
                  money,
                }),
                totals.totalPortfolioDisplay > 0
                  ? `${share(cash, totals.totalPortfolioDisplay)} of your net worth`
                  : null,
              ]
            : [`Cash at ${brokerageLabel(broker)}`, `${share(cash, allCash)} of all your cash`]
        }
      />
      {accounts.length > 0 && (
        <Group title={`By account (${accounts.length})`}>
          <ul className={rows.list}>
            {accounts.map((a) => (
              <Line
                key={a.key}
                icon={
                  <span className={rows.cashIcon} aria-hidden="true">
                    $
                  </span>
                }
                name={a.label.replace(/^Cash · /, '')}
                sub={brokerageLabel(a.sub)}
                value={money(a.value)}
                valueSub={share(a.value, cash)}
              />
            ))}
          </ul>
        </Group>
      )}
    </>
  );
}

/**
 * A quick look at a Dashboard figure without leaving the page: investments (top holdings and the
 * asset classes), dividends (next payouts, top payers and the years) or cash (by account).
 */
export function KpiQuickLook({ kind, ...props }) {
  return (
    <div className={rows.details}>
      {kind === 'investments' && <InvestmentsLook {...props} />}
      {kind === 'dividends' && <DividendsLook {...props} />}
      {kind === 'cash' && <CashLook {...props} />}
    </div>
  );
}
