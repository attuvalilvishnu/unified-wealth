'use client';

import { useMemo, useState } from 'react';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { buildRegisteredContributions } from '@/lib/portfolio/contributions';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { detectRecurringPurchases } from '@/lib/portfolio/recurringPurchases';
import {
  buildReturnProjection,
  deriveCalculatorDefaults,
} from '@/lib/portfolio/projectionCalculator';
import styles from './CalculatorView.module.css';

function formatCompactMoney(amount, currency = 'CAD') {
  const num = Number(amount || 0);
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const suffix = currency ? ` ${currency}` : '';
  if (abs >= 1_000_000) {
    return `${sign}$${(abs / 1_000_000).toFixed(2)}M${suffix}`;
  }
  return `${sign}$${Math.round(abs).toLocaleString('en-CA')}${suffix}`;
}

function formatFullMoney(amount, currency = 'CAD') {
  const num = Number(amount || 0);
  const sign = num < 0 ? '-' : '';
  return `${sign}$${Math.abs(num).toLocaleString('en-CA', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency}`;
}

export function CalculatorView({
  accounts = [],
  holdings = [],
  transactions = [],
  snapshots = [],
  contributionEntries = [],
  fxRate = null,
}) {
  const { displayCurrency } = usePreferences();
  const [selectedScope, setSelectedScope] = useState('ALL');
  const [tableMode, setTableMode] = useState('milestones');
  const [hoverYear, setHoverYear] = useState(null);

  const scopeOptions = useMemo(() => {
    const brokerages = Array.from(
      new Set((accounts || []).map((a) => a.brokerageName).filter(Boolean))
    ).sort();
    const regTypes = ['TFSA', 'FHSA', 'RRSP', 'RESP'].filter((t) =>
      (accounts || []).some((a) => String(a.accountType || '').toUpperCase().includes(t))
    );
    return [
      { value: 'ALL', label: 'All Accounts' },
      ...regTypes.map((t) => ({ value: `TYPE:${t}`, label: `${t} Accounts` })),
      ...brokerages.map((b) => ({ value: `BROKER:${b}`, label: b })),
    ];
  }, [accounts]);

  const scopedData = useMemo(() => {
    if (selectedScope === 'ALL') {
      return { accounts, holdings, transactions };
    }
    if (selectedScope.startsWith('TYPE:')) {
      const targetType = selectedScope.slice(5);
      const matchingAccounts = accounts.filter((a) =>
        String(a.accountType || '').toUpperCase().includes(targetType)
      );
      const ids = new Set(matchingAccounts.map((a) => a.id));
      return {
        accounts: matchingAccounts,
        holdings: holdings.filter((h) => ids.has(h.accountId)),
        transactions: transactions.filter((t) => ids.has(t.accountId)),
      };
    }
    if (selectedScope.startsWith('BROKER:')) {
      const broker = selectedScope.slice(7);
      const matchingAccounts = accounts.filter((a) => a.brokerageName === broker);
      const ids = new Set(matchingAccounts.map((a) => a.id));
      return {
        accounts: matchingAccounts,
        holdings: holdings.filter((h) => ids.has(h.accountId) || h.brokerageName === broker),
        transactions: transactions.filter((t) => ids.has(t.accountId) || t.brokerageName === broker),
      };
    }
    return { accounts, holdings, transactions };
  }, [accounts, holdings, transactions, selectedScope]);

  const defaults = useMemo(() => {
    const summary = buildPortfolioSummary({
      holdings: scopedData.holdings,
      accounts: scopedData.accounts,
      snapshots: selectedScope === 'ALL' ? snapshots : [],
      fxRate,
      displayCurrency,
    });
    const contributions = buildRegisteredContributions({
      accounts: scopedData.accounts,
      transactions: scopedData.transactions,
      manualEntries: selectedScope === 'ALL' ? contributionEntries : [],
      fxRate,
      targetCurrency: displayCurrency,
    });
    const dividends = buildDividendAnalytics({
      transactions: scopedData.transactions,
      holdings: scopedData.holdings,
      fxRate,
      displayCurrency,
    });
    const recurring = detectRecurringPurchases(scopedData.transactions);

    return deriveCalculatorDefaults({
      summary,
      snapshots: selectedScope === 'ALL' ? snapshots : [],
      recurring,
      contributions,
      dividends,
    });
  }, [scopedData, snapshots, contributionEntries, fxRate, displayCurrency, selectedScope]);

  const [overrides, setOverrides] = useState({});
  const overrideKey = `${selectedScope}:${displayCurrency}`;
  const currentOverride = overrides[overrideKey] || {};

  const projectionYears = currentOverride.projectionYears ?? 40;
  const startingBalance =
    currentOverride.startingBalance !== undefined
      ? currentOverride.startingBalance
      : defaults.startingBalance;
  const annualContribution =
    currentOverride.annualContribution !== undefined
      ? currentOverride.annualContribution
      : defaults.defaultAnnualContribution;
  const annualReturnPct =
    currentOverride.annualReturnPct !== undefined
      ? currentOverride.annualReturnPct
      : defaults.defaultAnnualReturnPct;
  const dividendYieldPct =
    currentOverride.dividendYieldPct !== undefined
      ? currentOverride.dividendYieldPct
      : defaults.defaultDividendYieldPct;
  const reinvestDividends = currentOverride.reinvestDividends ?? true;
  const adjustForInflation = currentOverride.adjustForInflation ?? false;
  const inflationPct = currentOverride.inflationPct ?? 2.0;
  const contributionGrowthPct = currentOverride.contributionGrowthPct ?? 0;
  const compounding = currentOverride.compounding ?? 'monthly';

  const updateField = (field, value) => {
    setOverrides((prev) => ({
      ...prev,
      [overrideKey]: {
        ...(prev[overrideKey] || {}),
        [field]: value,
      },
    }));
  };

  const resetToLiveDefaults = () => {
    setOverrides((prev) => {
      const next = { ...prev };
      delete next[overrideKey];
      return next;
    });
    setHoverYear(null);
  };

  const projection = useMemo(
    () =>
      buildReturnProjection({
        startingBalance,
        annualContribution,
        annualReturnPct,
        dividendYieldPct,
        reinvestDividends,
        inflationPct,
        adjustForInflation,
        contributionGrowthPct,
        compounding,
        maxYears: projectionYears,
      }),
    [
      startingBalance,
      annualContribution,
      annualReturnPct,
      dividendYieldPct,
      reinvestDividends,
      inflationPct,
      adjustForInflation,
      contributionGrowthPct,
      compounding,
      projectionYears,
    ]
  );

  const yearsCount = projection.maxYears;
  const chartW = 760;
  const chartH = 270;
  const padL = 64;
  const padR = 16;
  const padT = 16;
  const padB = 28;
  const innerW = chartW - padL - padR;
  const innerH = chartH - padT - padB;

  const maxY = Math.max(
    1,
    ...projection.schedule.map((row) => Math.max(row.endingBalance, row.cumulativeContributions))
  );

  const xForYear = (yr) => padL + (yr / Math.max(1, yearsCount)) * innerW;
  const yForVal = (val) => padT + innerH - (Math.max(0, val) / maxY) * innerH;

  const totalLinePath = projection.schedule
    .map((r, i) => `${i === 0 ? 'M' : 'L'} ${xForYear(r.year).toFixed(1)} ${yForVal(r.endingBalance).toFixed(1)}`)
    .join(' ');
  const totalAreaPath = `${totalLinePath} L ${xForYear(yearsCount).toFixed(1)} ${yForVal(0).toFixed(1)} L ${xForYear(0).toFixed(1)} ${yForVal(0).toFixed(1)} Z`;

  const principalLinePath = projection.schedule
    .map((r, i) => `${i === 0 ? 'M' : 'L'} ${xForYear(r.year).toFixed(1)} ${yForVal(r.cumulativeContributions).toFixed(1)}`)
    .join(' ');
  const principalAreaPath = `${principalLinePath} L ${xForYear(yearsCount).toFixed(1)} ${yForVal(0).toFixed(1)} L ${xForYear(0).toFixed(1)} ${yForVal(0).toFixed(1)} Z`;

  const resolvedHoverYear =
    hoverYear != null && hoverYear >= 0 && hoverYear <= yearsCount ? hoverYear : yearsCount;
  const activeRow = projection.schedule[resolvedHoverYear] || projection.schedule[yearsCount];
  const milestoneSet = new Set(projection.milestones.map((m) => m.year));

  const tableRows =
    tableMode === 'milestones'
      ? projection.milestones
      : projection.schedule.slice(1);

  const returnPresets = [
    ...(defaults.portfolioAvgPct != null
      ? [{ label: `Portfolio Avg (${defaults.portfolioAvgPct.toFixed(1)}%)`, value: Number(defaults.portfolioAvgPct.toFixed(1)) }]
      : []),
    { label: '5%', value: 5 },
    { label: '7%', value: 7 },
    { label: '9%', value: 9 },
    { label: '11%', value: 11 },
  ];

  const yearPresets = [5, 10, 20, 30, 40, 50];

  return (
    <div className={styles.page}>
      <div className={styles.headerRow}>
        <div className={styles.titleGroup}>
          <h1 className={styles.title}>Portfolio Return Calculator</h1>
          <p className={styles.subtitle}>
            Estimate compounded portfolio value and expected dividend income over {yearsCount} years using your live holdings, return average, and yearly contributions.
          </p>
        </div>

        <div className={styles.headerControls}>
          <FilterPillDropdown
            prefix="Scope:"
            value={selectedScope}
            options={scopeOptions}
            onChange={setSelectedScope}
            ariaLabel="Projection account scope"
            isActive={selectedScope !== 'ALL'}
          />
          <FilterPillDropdown
            prefix="Compounding:"
            value={compounding}
            options={[
              { value: 'monthly', label: 'Monthly' },
              { value: 'annual', label: 'Annual' },
            ]}
            onChange={(val) => updateField('compounding', val)}
            ariaLabel="Compounding frequency"
          />
        </div>
      </div>

      {/* Milestone cards */}
      <div className={styles.milestonesGrid}>
        {projection.milestones.map((m) => (
          <div
            key={m.year}
            className={`${styles.milestoneCard} ${
              m.year === yearsCount ? styles.milestoneCardFeatured : ''
            }`}
          >
            <div className={styles.milestoneTop}>
              <span className={styles.milestoneYear}>{m.year} Years</span>
              <span className={styles.milestoneMultiple}>{m.multiple.toFixed(1)}x</span>
            </div>
            <div className={styles.milestoneValue}>
              {formatCompactMoney(m.endingBalance, displayCurrency)}
            </div>
            <div className={styles.milestoneBreakdown}>
              <span>Principal: {formatCompactMoney(m.cumulativeContributions, displayCurrency)}</span>
              <span className={styles.growthText}>
                Growth: +{formatCompactMoney(m.cumulativeGrowth, displayCurrency)} ({m.growthSharePct.toFixed(0)}%)
              </span>
              <span className={styles.dividendText}>
                Est. Dividend: {formatCompactMoney(m.yearlyDividend, displayCurrency)}/yr
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* Inputs + Chart */}
      <div className={styles.topGrid}>
        <div className={styles.card}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle}>Assumptions</h2>
            <button type="button" className={styles.resetBtn} onClick={resetToLiveDefaults}>
              Reset to live data
            </button>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldHeader}>
              <span>Projection Horizon</span>
              <span className={styles.fieldValuePill}>{yearsCount} Years</span>
            </div>
            <div className={styles.inputWrap}>
              <input
                type="number"
                inputMode="decimal"
                min="1"
                max="50"
                step="1"
                aria-label="Projection Horizon Years"
                className={styles.numberInput}
                value={yearsCount}
                onChange={(e) => {
                  const val = Math.max(1, Math.min(50, Math.round(Number(e.target.value) || 1)));
                  updateField('projectionYears', val);
                  setHoverYear(null);
                }}
              />
              <span className={styles.inputSuffix}>years</span>
            </div>
            <input
              type="range"
              min="1"
              max="50"
              step="1"
              aria-label="Projection Years Slider"
              className={styles.slider}
              value={yearsCount}
              onChange={(e) => {
                updateField('projectionYears', Number(e.target.value));
                setHoverYear(null);
              }}
            />
            <div className={styles.presetRow}>
              {yearPresets.map((yr) => (
                <button
                  key={yr}
                  type="button"
                  className={`${styles.presetBtn} ${
                    yearsCount === yr ? styles.presetBtnActive : ''
                  }`}
                  onClick={() => {
                    updateField('projectionYears', yr);
                    setHoverYear(null);
                  }}
                >
                  {yr}Y
                </button>
              ))}
            </div>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldHeader}>
              <span>Current Portfolio Balance</span>
              <span className={styles.fieldValuePill}>
                Live: {formatCompactMoney(defaults.startingBalance, displayCurrency)}
              </span>
            </div>
            <div className={styles.inputWrap}>
              <span className={styles.inputPrefix}>$</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="500"
                aria-label="Starting Portfolio Balance"
                className={styles.numberInput}
                value={startingBalance}
                onChange={(e) => updateField('startingBalance', Math.max(0, Number(e.target.value) || 0))}
              />
              <span className={styles.inputSuffix}>{displayCurrency}</span>
            </div>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldHeader}>
              <span>Expected Yearly Contribution</span>
              <span className={styles.fieldValuePill}>
                {formatCompactMoney(annualContribution / 12, displayCurrency)}/mo
              </span>
            </div>
            <div className={styles.inputWrap}>
              <span className={styles.inputPrefix}>$</span>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                step="500"
                aria-label="Expected Yearly Contribution"
                className={styles.numberInput}
                value={annualContribution}
                onChange={(e) => updateField('annualContribution', Math.max(0, Number(e.target.value) || 0))}
              />
              <span className={styles.inputSuffix}>/ yr</span>
            </div>
            <input
              type="range"
              min="0"
              max="120000"
              step="500"
              aria-label="Yearly Contribution Slider"
              className={styles.slider}
              value={Math.min(120000, annualContribution)}
              onChange={(e) => updateField('annualContribution', Number(e.target.value))}
            />
          </div>

          <div className={styles.field}>
            <div className={styles.fieldHeader}>
              <span>Expected Annual Growth Return</span>
              <span className={styles.fieldValuePill}>
                {Number(annualReturnPct).toFixed(1)}% · Total {projection.totalNominalReturnPct.toFixed(1)}%
              </span>
            </div>
            <div className={styles.inputWrap}>
              <input
                type="number"
                inputMode="decimal"
                min="-20"
                max="40"
                step="0.5"
                aria-label="Expected Annual Return Percentage"
                className={styles.numberInput}
                value={annualReturnPct}
                onChange={(e) => updateField('annualReturnPct', Number(e.target.value) || 0)}
              />
              <span className={styles.inputSuffix}>%</span>
            </div>
            <input
              type="range"
              min="0"
              max="20"
              step="0.5"
              aria-label="Annual Return Slider"
              className={styles.slider}
              value={Math.max(0, Math.min(20, annualReturnPct))}
              onChange={(e) => updateField('annualReturnPct', Number(e.target.value))}
            />
            <div className={styles.presetRow}>
              {returnPresets.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className={`${styles.presetBtn} ${
                    Math.abs(annualReturnPct - p.value) < 0.05 ? styles.presetBtnActive : ''
                  }`}
                  onClick={() => updateField('annualReturnPct', p.value)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldHeader}>
              <span>Expected Dividend Yield</span>
              <span className={styles.fieldValuePill}>
                {Number(dividendYieldPct).toFixed(2)}% ({formatCompactMoney((startingBalance * dividendYieldPct) / 100, displayCurrency)}/yr now)
              </span>
            </div>
            <div className={styles.inputWrap}>
              <input
                type="number"
                inputMode="decimal"
                min="0"
                max="15"
                step="0.1"
                aria-label="Expected Dividend Yield Percentage"
                className={styles.numberInput}
                value={dividendYieldPct}
                onChange={(e) => updateField('dividendYieldPct', Math.max(0, Number(e.target.value) || 0))}
              />
              <span className={styles.inputSuffix}>%</span>
            </div>
            <input
              type="range"
              min="0"
              max="10"
              step="0.1"
              aria-label="Dividend Yield Slider"
              className={styles.slider}
              value={Math.max(0, Math.min(10, dividendYieldPct))}
              onChange={(e) => updateField('dividendYieldPct', Number(e.target.value))}
            />
          </div>

          <div className={styles.toggleRow}>
            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={reinvestDividends}
                onChange={(e) => updateField('reinvestDividends', e.target.checked)}
              />
              Reinvest dividends (DRIP compounding)
            </label>
          </div>

          <div className={styles.field}>
            <div className={styles.fieldHeader}>
              <span>Annual Contribution Step-up</span>
              <span className={styles.fieldValuePill}>{contributionGrowthPct}% / yr</span>
            </div>
            <input
              type="range"
              min="0"
              max="10"
              step="0.5"
              aria-label="Annual Contribution Step-up Slider"
              className={styles.slider}
              value={contributionGrowthPct}
              onChange={(e) => updateField('contributionGrowthPct', Number(e.target.value))}
            />
          </div>

          <div className={styles.toggleRow}>
            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                className={styles.checkbox}
                checked={adjustForInflation}
                onChange={(e) => updateField('adjustForInflation', e.target.checked)}
              />
              Adjust for {inflationPct}% inflation (today&apos;s dollars)
            </label>
          </div>

          <div className={styles.metaNote}>
            {defaults.portfolioAvgPct != null ? (
              <>
                Live return: <strong>{defaults.portfolioAvgPct.toFixed(2)}%</strong>
                {defaults.snapshotAnnualizedPct != null ? ' (snapshot annualized)' : ' (on what you hold now)'}.
              </>
            ) : (
              <>Using 7.0% baseline growth return.</>
            )}{' '}
            {defaults.liveExpectedAnnualDividend > 0
              ? `Forward dividend: ${formatCompactMoney(defaults.liveExpectedAnnualDividend, displayCurrency)}/yr (${defaults.defaultDividendYieldPct.toFixed(2)}%). `
              : null}
            {defaults.recurringAnnual > 0
              ? `Recurring buys: ~${formatCompactMoney(defaults.recurringAnnual, displayCurrency)}/yr.`
              : defaults.currentYearRegistered > 0
              ? `Current-year contributions: ${formatCompactMoney(defaults.currentYearRegistered, displayCurrency)}.`
              : null}
          </div>
        </div>

        {/* SVG Chart Card */}
        <div className={styles.chartCard}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle}>{yearsCount}-Year Wealth Trajectory</h2>
            <div className={styles.chartLegend}>
              <span className={styles.legendItem}>
                <span className={styles.legendDotTeal} />
                Total Projected Value
              </span>
              <span className={styles.legendItem}>
                <span className={styles.legendDotSlate} />
                Total Principal Contributed
              </span>
            </div>
          </div>

          <div className={styles.chartWrap}>
            <svg
              viewBox={`0 0 ${chartW} ${chartH}`}
              className={styles.chartSvg}
              role="img"
              aria-label={`${yearsCount}-year portfolio growth projection chart`}
            >
              <defs>
                <linearGradient id="calcTotalGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#2dd4bf" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="#2dd4bf" stopOpacity="0.02" />
                </linearGradient>
                <linearGradient id="calcPrincipalGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#64748b" stopOpacity="0.32" />
                  <stop offset="100%" stopColor="#64748b" stopOpacity="0.06" />
                </linearGradient>
              </defs>

              {[0, 0.25, 0.5, 0.75, 1].map((t) => {
                const val = maxY * t;
                const y = yForVal(val);
                return (
                  <g key={t}>
                    <line
                      x1={padL}
                      y1={y}
                      x2={chartW - padR}
                      y2={y}
                      stroke="rgba(255,255,255,0.07)"
                      strokeDasharray={t === 0 ? undefined : '3 3'}
                    />
                    <text
                      x={padL - 8}
                      y={y + 4}
                      textAnchor="end"
                      fill="#6b7280"
                      fontSize="11"
                    >
                      {formatCompactMoney(val, '')}
                    </text>
                  </g>
                );
              })}

              {projection.milestones.map((m) => (
                <g key={m.year}>
                  <line
                    x1={xForYear(m.year)}
                    y1={padT}
                    x2={xForYear(m.year)}
                    y2={chartH - padB}
                    stroke="rgba(255,255,255,0.08)"
                    strokeDasharray="3 4"
                  />
                  <text
                    x={xForYear(m.year)}
                    y={chartH - 8}
                    textAnchor="middle"
                    fill="#9ca3af"
                    fontSize="11"
                  >
                    {m.year}Y
                  </text>
                </g>
              ))}

              <path d={totalAreaPath} fill="url(#calcTotalGrad)" />
              <path d={principalAreaPath} fill="url(#calcPrincipalGrad)" />
              <path
                d={principalLinePath}
                fill="none"
                stroke="#64748b"
                strokeWidth="2"
              />
              <path
                d={totalLinePath}
                fill="none"
                stroke="#2dd4bf"
                strokeWidth="2.5"
              />

              <line
                x1={xForYear(activeRow.year)}
                y1={padT}
                x2={xForYear(activeRow.year)}
                y2={chartH - padB}
                stroke="rgba(45, 212, 191, 0.55)"
                strokeWidth="1.5"
              />
              <circle
                cx={xForYear(activeRow.year)}
                cy={yForVal(activeRow.endingBalance)}
                r="5"
                fill="#2dd4bf"
                stroke="#0d1014"
                strokeWidth="2"
              />
              <circle
                cx={xForYear(activeRow.year)}
                cy={yForVal(activeRow.cumulativeContributions)}
                r="4"
                fill="#94a3b8"
                stroke="#0d1014"
                strokeWidth="2"
              />

              {projection.schedule.map((row) => {
                const colW = innerW / Math.max(1, yearsCount);
                return (
                  <rect
                    key={row.year}
                    x={xForYear(row.year) - colW / 2}
                    y={padT}
                    width={colW}
                    height={innerH}
                    fill="transparent"
                    onMouseEnter={() => setHoverYear(row.year)}
                  />
                );
              })}
            </svg>
          </div>

          <div className={styles.tooltipBar}>
            <span>
              <strong>Year {activeRow.year}</strong>
            </span>
            <span>
              Projected Total:{' '}
              <strong style={{ color: '#2dd4bf' }}>
                {formatFullMoney(activeRow.endingBalance, displayCurrency)}
              </strong>
            </span>
            <span>
              Principal:{' '}
              <strong>{formatFullMoney(activeRow.cumulativeContributions, displayCurrency)}</strong>
            </span>
            <span>
              Growth:{' '}
              <strong style={{ color: '#34d399' }}>
                +{formatFullMoney(activeRow.cumulativeGrowth, displayCurrency)}
              </strong>
            </span>
            <span>
              Est. Dividend:{' '}
              <strong className={styles.dividendText}>
                {formatFullMoney(activeRow.yearlyDividend, displayCurrency)}/yr
              </strong>
            </span>
          </div>
        </div>
      </div>

      {/* Milestone & Year-by-Year Schedule Table */}
      <div className={styles.card}>
        <div className={styles.tableHeader}>
          <h2 className={styles.cardTitle}>Projection Schedule</h2>
          <div className={styles.tabGroup}>
            <button
              type="button"
              className={`${styles.tabBtn} ${tableMode === 'milestones' ? styles.tabBtnActive : ''}`}
              onClick={() => setTableMode('milestones')}
            >
              Milestones
            </button>
            <button
              type="button"
              className={`${styles.tabBtn} ${tableMode === 'yearly' ? styles.tabBtnActive : ''}`}
              onClick={() => setTableMode('yearly')}
            >
              Year by Year (1–{yearsCount}Y)
            </button>
          </div>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Year</th>
                <th>Yearly Contribution</th>
                <th>Total Principal</th>
                <th>Total Growth</th>
                <th>Est. Dividend / yr</th>
                <th>Projected Balance</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row) => {
                const isMilestone = milestoneSet.has(row.year);
                return (
                  <tr
                    key={row.year}
                    className={isMilestone ? styles.milestoneRow : undefined}
                  >
                    <td>Year {row.year}</td>
                    <td>{formatFullMoney(row.yearlyContribution, displayCurrency)}</td>
                    <td>{formatFullMoney(row.cumulativeContributions, displayCurrency)}</td>
                    <td className={styles.growthText}>
                      +{formatFullMoney(row.cumulativeGrowth, displayCurrency)}
                    </td>
                    <td className={styles.dividendText}>
                      {formatFullMoney(row.yearlyDividend, displayCurrency)}
                    </td>
                    <td>
                      <strong>{formatFullMoney(row.endingBalance, displayCurrency)}</strong>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
