'use client';

import { useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { listBrokerages } from '@/lib/portfolio/brokerages';
import { buildPortfolioSummary, computeInvestmentReturn } from '@/lib/portfolio/calculator';
import { buildRegisteredContributions } from '@/lib/portfolio/contributions';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { detectRecurringPurchases } from '@/lib/portfolio/recurringPurchases';
import {
  buildReturnProjection,
  deriveCalculatorDefaults,
  monthlyNeededForGoal,
  yearGoalReached,
} from '@/lib/portfolio/projectionCalculator';
import { formatCurrency, HIDDEN_AMOUNT } from '@/utils/format';
import { ProjectionChart } from './ProjectionChart';
import styles from './CalculatorView.module.css';

const RETURN_PRESETS = [
  { value: 5, label: 'Careful' },
  { value: 7, label: 'Balanced' },
  { value: 9, label: 'Growth' },
];
const YEAR_PRESETS = [5, 10, 20, 30, 40];
const MILESTONES = [5, 10, 20, 30, 40, 50];
const BALANCED = 7;

function isAccountOfType(account, type) {
  return String(account.accountType || '').toUpperCase().includes(type);
}

/** A number typed in a box: empty while being typed, never below `min`. */
function readNumber(text, min = 0) {
  if (text === '') return '';
  const value = Number(text);
  return Number.isFinite(value) ? Math.max(min, value) : '';
}

export function CalculatorView({
  accounts = [],
  holdings = [],
  transactions = [],
  contributionEntries = [],
  fxRate = null,
}) {
  const { displayCurrency, hideBalances } = usePreferences();
  const [broker, setBroker] = useState('ALL');
  const [accountType, setAccountType] = useState('ALL');
  const [showEveryYear, setShowEveryYear] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const scope = broker === 'ALL' && accountType === 'ALL' ? 'ALL' : `${broker}:${accountType}`;

  const money = (value, options) =>
    hideBalances ? HIDDEN_AMOUNT : formatCurrency(value, displayCurrency, options);
  const whole = (value) => money(value, { decimals: 0 });

  const brokerages = useMemo(() => listBrokerages(accounts), [accounts]);
  const typesAt = (name) =>
    ['TFSA', 'FHSA', 'RRSP', 'RESP'].filter((type) =>
      accounts.some((a) => (name === 'ALL' || a.brokerageName === name) && isAccountOfType(a, type))
    );

  const handleBrokerChange = (name) => {
    setBroker(name);
    if (accountType !== 'ALL' && !typesAt(name).includes(accountType)) setAccountType('ALL');
  };

  const scoped = useMemo(() => {
    if (scope === 'ALL') return { accounts, holdings, transactions };
    const chosen = accounts.filter(
      (a) =>
        (broker === 'ALL' || a.brokerageName === broker) &&
        (accountType === 'ALL' || isAccountOfType(a, accountType))
    );
    const ids = new Set(chosen.map((a) => a.id));
    const inScope = (item) => ids.has(item.accountId);
    return {
      accounts: chosen,
      holdings: holdings.filter(inScope),
      transactions: transactions.filter(inScope),
    };
  }, [accounts, holdings, transactions, broker, accountType, scope]);

  // Today's figures the plan starts from
  const live = useMemo(() => {
    const summary = buildPortfolioSummary({
      holdings: scoped.holdings,
      accounts: scoped.accounts,
      fxRate,
      displayCurrency,
    });
    const defaults = deriveCalculatorDefaults({
      summary,
      recurring: detectRecurringPurchases(scoped.transactions),
      contributions: buildRegisteredContributions({
        accounts: scoped.accounts,
        transactions: scoped.transactions,
        manualEntries: scope === 'ALL' ? contributionEntries : [],
        fxRate,
        targetCurrency: displayCurrency,
      }),
      dividends: buildDividendAnalytics({
        transactions: scoped.transactions,
        holdings: scoped.holdings,
        fxRate,
        displayCurrency,
      }),
    });
    const { estimate, yearlyPct } = computeInvestmentReturn({
      accounts: scoped.accounts,
      holdings: scoped.holdings,
      transactions: scoped.transactions,
      fxRate,
      displayCurrency,
    });
    const yours = estimate && Number.isFinite(yearlyPct) ? Number(yearlyPct.toFixed(1)) : null;
    return {
      balance: Math.round(defaults.startingBalance),
      monthly: Math.round(defaults.defaultAnnualContribution / 12),
      monthlySource:
        defaults.recurringAnnual > 0
          ? 'your recurring buys'
          : defaults.currentYearRegistered > 0
            ? 'what you added this year'
            : null,
      dividendYieldPct: defaults.defaultDividendYieldPct,
      yearlyReturnPct: yours,
    };
  }, [scoped, scope, contributionEntries, fxRate, displayCurrency]);

  // What the user changed, kept per accounts shown and currency
  const [changes, setChanges] = useState({});
  const key = `${scope}:${displayCurrency}`;
  const changed = changes[key] || {};
  const pick = (field, fallback) => (changed[field] !== undefined ? changed[field] : fallback);
  const set = (field, value) =>
    setChanges((prev) => ({ ...prev, [key]: { ...(prev[key] || {}), [field]: value } }));
  const resetPlan = () =>
    setChanges((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const startingBalance = pick('startingBalance', live.balance);
  const monthly = pick('monthly', live.monthly);
  const returnPct = pick('returnPct', BALANCED);
  const years = pick('years', 20);
  const goal = pick('goal', '');
  const dividendYieldPct = pick('dividendYieldPct', live.dividendYieldPct);
  const reinvestDividends = pick('reinvestDividends', true);
  const raisePct = pick('raisePct', 0);
  const todaysDollars = pick('todaysDollars', false);
  const inflationPct = pick('inflationPct', 2);
  const compounding = pick('compounding', 'monthly');

  // Dividends are part of the expected return, so the price grows by the rest.
  const assumptions = {
    startingBalance: Number(startingBalance) || 0,
    annualReturnPct: (Number(returnPct) || 0) - (reinvestDividends ? Number(dividendYieldPct) || 0 : 0),
    dividendYieldPct: Number(dividendYieldPct) || 0,
    reinvestDividends,
    contributionGrowthPct: Number(raisePct) || 0,
    adjustForInflation: todaysDollars,
    inflationPct: Number(inflationPct) || 0,
    compounding,
  };
  const yearsShown = Math.max(1, Math.min(50, Math.round(Number(years) || 1)));
  const projection = buildReturnProjection({
    ...assumptions,
    annualContribution: (Number(monthly) || 0) * 12,
    maxYears: yearsShown,
  });
  const end = projection.schedule[yearsShown];
  const putIn = end.cumulativeContributions;
  const growth = end.endingBalance - putIn;
  const goalAmount = Number(goal) || 0;
  const goalYear = yearGoalReached(
    buildReturnProjection({ ...assumptions, annualContribution: (Number(monthly) || 0) * 12, maxYears: 50 })
      .schedule,
    goalAmount
  );
  const goalMonthly =
    goalAmount > 0 && (goalYear === null || goalYear > yearsShown)
      ? monthlyNeededForGoal({ ...assumptions, goal: goalAmount, years: yearsShown })
      : null;

  const milestoneRows = showEveryYear
    ? projection.schedule.slice(1)
    : projection.schedule.filter(
        (row) => MILESTONES.includes(row.year) && row.year < yearsShown
      ).concat(end);
  const returnChoices = [
    ...RETURN_PRESETS,
    ...(live.yearlyReturnPct !== null && live.yearlyReturnPct > 0
      ? [{ value: live.yearlyReturnPct, label: 'Yours so far' }]
      : []),
  ];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.h1}>Calculator</h1>
          <p className={styles.note}>
            See what your portfolio could grow to, and what it would pay you each year.
          </p>
        </div>
        {typesAt(broker).length > 0 && (
          <FilterPillDropdown
            prefix="Accounts:"
            value={accountType}
            options={[
              { value: 'ALL', label: 'All' },
              ...typesAt(broker).map((type) => ({ value: type, label: type })),
            ]}
            onChange={setAccountType}
            ariaLabel="Accounts in the plan"
            isActive={accountType !== 'ALL'}
          />
        )}
      </header>

      <BrokerageTabs brokerages={brokerages} value={broker} onChange={handleBrokerChange} />

      <div className={styles.layout}>
        <section className={styles.plan} aria-label="Your plan">
          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>Your plan</h2>
            {Object.keys(changed).length > 0 && (
              <button type="button" className={styles.linkBtn} onClick={resetPlan}>
                Use my numbers
              </button>
            )}
          </div>

          <label className={styles.field}>
            <span className={styles.label}>Start with</span>
            <span className={styles.inputWrap}>
              <span className={styles.affix}>$</span>
              <input
                aria-label="Start with"
                className={styles.input}
                type="number"
                inputMode="decimal"
                min="0"
                step="100"
                value={startingBalance}
                onChange={(e) => set('startingBalance', readNumber(e.target.value))}
              />
            </span>
            <span className={styles.hint}>Your portfolio today is {whole(live.balance)}</span>
          </label>

          <label className={styles.field}>
            <span className={styles.label}>Add each month</span>
            <span className={styles.inputWrap}>
              <span className={styles.affix}>$</span>
              <input
                aria-label="Add each month"
                className={styles.input}
                type="number"
                inputMode="decimal"
                min="0"
                step="50"
                value={monthly}
                onChange={(e) => set('monthly', readNumber(e.target.value))}
              />
            </span>
            <span className={styles.hint}>
              {live.monthlySource
                ? `About ${whole(live.monthly)} from ${live.monthlySource}`
                : 'A starting guess, change it to what you plan to add'}
            </span>
          </label>

          <div className={styles.field}>
            <span className={styles.label} id="return-label">
              Expected return a year
            </span>
            <div className={styles.segments} role="group" aria-labelledby="return-label">
              {returnChoices.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  aria-pressed={Number(returnPct) === choice.value}
                  className={`${styles.segment} ${
                    Number(returnPct) === choice.value ? styles.segmentActive : ''
                  }`}
                  onClick={() => set('returnPct', choice.value)}
                >
                  <strong>{choice.value}%</strong>
                  <span>{choice.label}</span>
                </button>
              ))}
            </div>
            <span className={styles.inputWrap}>
              <input
                className={styles.input}
                type="number"
                inputMode="decimal"
                min="-20"
                max="40"
                step="0.5"
                aria-label="Expected return a year"
                value={returnPct}
                onChange={(e) => set('returnPct', readNumber(e.target.value, -20))}
              />
              <span className={styles.affix}>%</span>
            </span>
            <span className={styles.hint}>
              Including dividends.
              {live.yearlyReturnPct !== null &&
                ` Your portfolio has made ${live.yearlyReturnPct}% a year so far.`}
            </span>
          </div>

          <div className={styles.field}>
            <span className={styles.label} id="years-label">
              Years
            </span>
            <div className={styles.segments} role="group" aria-labelledby="years-label">
              {YEAR_PRESETS.map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={yearsShown === value}
                  className={`${styles.segment} ${yearsShown === value ? styles.segmentActive : ''}`}
                  onClick={() => set('years', value)}
                >
                  <strong>{value}</strong>
                </button>
              ))}
            </div>
            <input
              className={styles.slider}
              type="range"
              min="1"
              max="50"
              aria-label="Years"
              value={yearsShown}
              onChange={(e) => set('years', Number(e.target.value))}
            />
          </div>

          <label className={styles.field}>
            <span className={styles.label}>
              Goal <span className={styles.optional}>optional</span>
            </span>
            <span className={styles.inputWrap}>
              <span className={styles.affix}>$</span>
              <input
                aria-label="Goal"
                className={styles.input}
                type="number"
                inputMode="decimal"
                min="0"
                step="10000"
                placeholder="e.g. 1000000"
                value={goal}
                onChange={(e) => set('goal', readNumber(e.target.value))}
              />
            </span>
          </label>

          <button
            type="button"
            className={styles.moreBtn}
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((open) => !open)}
          >
            More options
            <ChevronDown size={16} aria-hidden="true" className={moreOpen ? styles.flip : ''} />
          </button>
          {moreOpen && (
            <div className={styles.more}>
              <label className={styles.field}>
                <span className={styles.label}>Dividend yield</span>
                <span className={styles.inputWrap}>
                  <input
                aria-label="Dividend yield"
                    className={styles.input}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="15"
                    step="0.1"
                    value={dividendYieldPct}
                    onChange={(e) => set('dividendYieldPct', readNumber(e.target.value))}
                  />
                  <span className={styles.affix}>%</span>
                </span>
                <span className={styles.hint}>
                  Yours today is {live.dividendYieldPct.toFixed(2)}%
                </span>
              </label>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={reinvestDividends}
                  onChange={(e) => set('reinvestDividends', e.target.checked)}
                />
                Reinvest dividends
              </label>
              <label className={styles.field}>
                <span className={styles.label}>Raise what I add each year by</span>
                <span className={styles.inputWrap}>
                  <input
                aria-label="Raise what I add each year by"
                    className={styles.input}
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="20"
                    step="0.5"
                    value={raisePct}
                    onChange={(e) => set('raisePct', readNumber(e.target.value))}
                  />
                  <span className={styles.affix}>%</span>
                </span>
              </label>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={todaysDollars}
                  onChange={(e) => set('todaysDollars', e.target.checked)}
                />
                Show in today’s dollars ({inflationPct}% inflation a year)
              </label>
              <div className={styles.field}>
                <span className={styles.label} id="compound-label">
                  Growth added
                </span>
                <div className={styles.segments} role="group" aria-labelledby="compound-label">
                  {[
                    ['monthly', 'Monthly'],
                    ['annual', 'Yearly'],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={compounding === value}
                      className={`${styles.segment} ${
                        compounding === value ? styles.segmentActive : ''
                      }`}
                      onClick={() => set('compounding', value)}
                    >
                      <strong>{label}</strong>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </section>

        <section className={styles.result} aria-label="Where it could be">
          <div className={styles.hero}>
            <span className={styles.heroLabel}>
              In {yearsShown} {yearsShown === 1 ? 'year' : 'years'}
              {todaysDollars && ', in today’s dollars'}
            </span>
            <span className={`${styles.heroValue} tabular-nums`}>{whole(end.endingBalance)}</span>
            <span className={styles.heroSub}>
              {whole(putIn)} put in · {growth >= 0 ? '+' : ''}
              {whole(growth)} growth
            </span>
          </div>

          <dl className={styles.stats}>
            <div>
              <dt>Dividends a year then</dt>
              <dd className="tabular-nums">{whole(end.yearlyDividend)}</dd>
              <span className={styles.hint}>{whole(end.yearlyDividend / 12)} a month</span>
            </div>
            <div>
              <dt>Growth share</dt>
              <dd className="tabular-nums">
                {end.endingBalance > 0 ? Math.max(0, Math.round((growth / end.endingBalance) * 100)) : 0}%
              </dd>
              <span className={styles.hint}>of the value</span>
            </div>
            {goalAmount > 0 && (
              <div className={styles.goalStat}>
                <dt>Goal of {whole(goalAmount)}</dt>
                <dd>
                  {goalYear === null
                    ? 'Not within 50 years'
                    : goalYear === 0
                      ? 'Reached'
                      : `In year ${goalYear}`}
                </dd>
                <span className={styles.hint}>
                  {goalMonthly === null
                    ? goalYear !== null && goalYear <= yearsShown
                      ? 'At this plan'
                      : 'Out of reach in these years'
                    : `Add ${whole(goalMonthly)} a month to reach it in ${yearsShown} years`}
                </span>
              </div>
            )}
          </dl>

          <ProjectionChart
            schedule={projection.schedule}
            goal={goalAmount}
            formatAmount={whole}
            hidden={hideBalances}
          />

          <div className={styles.sectionHead}>
            <h2 className={styles.sectionTitle}>Year by year</h2>
          </div>
          <div className={styles.tableWrap}>
            <table className={`${styles.table} tabular-nums`}>
              <thead>
                <tr>
                  <th scope="col">Year</th>
                  <th scope="col">Value</th>
                  <th scope="col">Put in</th>
                  <th scope="col">Dividends a year</th>
                </tr>
              </thead>
              <tbody>
                {milestoneRows.map((row) => (
                  <tr key={row.year}>
                    <th scope="row">{row.year}</th>
                    <td>{whole(row.endingBalance)}</td>
                    <td>{whole(row.cumulativeContributions)}</td>
                    <td>{whole(row.yearlyDividend)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {yearsShown > 1 && (
            <button
              type="button"
              className={styles.showAll}
              aria-expanded={showEveryYear}
              onClick={() => setShowEveryYear((open) => !open)}
            >
              {showEveryYear ? 'Show milestones only' : `Show every year (${yearsShown})`}
            </button>
          )}
          <p className={styles.note}>
            An estimate with a steady return; real markets go up and down. Not advice.
          </p>
        </section>
      </div>
    </div>
  );
}
