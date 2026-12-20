export const PROJECTION_MILESTONES = [5, 10, 20, 30, 40];

/**
 * Computes future value schedule year-by-year from year 0 to maxYears (1..50, default 40).
 * Supports monthly or annual compounding, expected dividend yield (with DRIP toggle),
 * annual contribution step-up, and optional inflation adjustment (real terms).
 */
export function buildReturnProjection({
  startingBalance = 0,
  annualContribution = 0,
  annualReturnPct = 7,
  dividendYieldPct = 0,
  reinvestDividends = true,
  inflationPct = 0,
  adjustForInflation = false,
  contributionGrowthPct = 0,
  compounding = 'monthly',
  maxYears = 40,
} = {}) {
  const years = Math.max(1, Math.min(50, Math.round(Number(maxYears) || 40)));
  const start = Math.max(0, Number(startingBalance) || 0);
  const baseAnnualContrib = Math.max(0, Number(annualContribution) || 0);
  const priceReturnRate = (Number(annualReturnPct) || 0) / 100;
  const divYieldRate = Math.max(0, Number(dividendYieldPct) || 0) / 100;
  const nominalRate = reinvestDividends ? priceReturnRate + divYieldRate : priceReturnRate;
  const inflRate = adjustForInflation ? Math.max(0, Number(inflationPct) || 0) / 100 : 0;
  const contribStep = (Number(contributionGrowthPct) || 0) / 100;

  // Real rate via Fisher equation when inflation-adjusted
  const effectiveAnnualRate =
    adjustForInflation && inflRate > -1
      ? (1 + nominalRate) / (1 + inflRate) - 1
      : nominalRate;

  const schedule = [
    {
      year: 0,
      startingBalance: start,
      yearlyContribution: 0,
      yearlyGrowth: 0,
      yearlyDividend: start * divYieldRate,
      endingBalance: start,
      cumulativeContributions: start,
      cumulativeGrowth: 0,
      cumulativeDividends: 0,
    },
  ];

  let balance = start;
  let cumulativeContribs = start;
  let cumulativeGrowth = 0;
  let cumulativeDividends = 0;

  for (let yr = 1; yr <= years; yr += 1) {
    const yearStart = balance;
    const yearlyContrib = baseAnnualContrib * Math.pow(1 + contribStep, yr - 1);

    if (compounding === 'annual') {
      const growth = (balance + yearlyContrib) * effectiveAnnualRate;
      balance = balance + yearlyContrib + growth;
      cumulativeContribs += yearlyContrib;
      cumulativeGrowth += growth;
    } else {
      const monthlyRate = effectiveAnnualRate / 12;
      const monthlyContrib = yearlyContrib / 12;
      for (let m = 0; m < 12; m += 1) {
        balance = (balance + monthlyContrib) * (1 + monthlyRate);
      }
      cumulativeContribs += yearlyContrib;
      cumulativeGrowth = balance - cumulativeContribs;
    }

    const yearlyDividend = Math.max(0, balance * divYieldRate);
    cumulativeDividends += yearlyDividend;

    schedule.push({
      year: yr,
      startingBalance: yearStart,
      yearlyContribution: yearlyContrib,
      yearlyGrowth: balance - yearStart - yearlyContrib,
      yearlyDividend,
      endingBalance: balance,
      cumulativeContributions: cumulativeContribs,
      cumulativeGrowth,
      cumulativeDividends,
    });
  }

  const milestoneYears = PROJECTION_MILESTONES.filter((yr) => yr <= years);
  if (!milestoneYears.includes(years)) {
    milestoneYears.push(years);
  }

  const milestones = milestoneYears.map((yr) => {
    const row = schedule[yr] || schedule[schedule.length - 1];
    const principal = row.cumulativeContributions;
    const multiple = principal > 0 ? row.endingBalance / principal : 0;
    return {
      ...row,
      multiple,
      growthSharePct:
        row.endingBalance > 0 ? Math.max(0, (row.cumulativeGrowth / row.endingBalance) * 100) : 0,
    };
  });

  return {
    schedule,
    milestones,
    maxYears: years,
    effectiveAnnualRatePct: effectiveAnnualRate * 100,
    totalNominalReturnPct: (reinvestDividends ? priceReturnRate + divYieldRate : priceReturnRate) * 100,
  };
}

/**
 * Estimates sensible default portfolio return %, dividend yield %, and annualized contribution
 * from the user's live portfolio summary, snapshots, dividends, and recurring purchases.
 */
export function deriveCalculatorDefaults({
  summary = null,
  snapshots = [],
  recurring = null,
  contributions = null,
  dividends = null,
} = {}) {
  const startingBalance = Math.max(0, Number(summary?.totals?.totalPortfolioDisplay || 0));

  // Snapshot annualized return if we have >= 30 days of history
  let snapshotAnnualizedPct = null;
  if (Array.isArray(snapshots) && snapshots.length >= 2) {
    const sorted = [...snapshots].sort((a, b) =>
      String(a.snapshotDate || '').localeCompare(String(b.snapshotDate || ''))
    );
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    const firstVal = Number(first?.totalValueCad || 0);
    const lastVal = Number(last?.totalValueCad || 0);
    const msDiff =
      new Date(last?.snapshotDate || 0).getTime() - new Date(first?.snapshotDate || 0).getTime();
    const days = msDiff / (1000 * 60 * 60 * 24);
    if (firstVal > 0 && lastVal > 0 && days >= 30) {
      const totalRatio = lastVal / firstVal;
      const annualized = (Math.pow(totalRatio, 365.25 / days) - 1) * 100;
      if (Number.isFinite(annualized) && annualized > -95 && annualized < 200) {
        snapshotAnnualizedPct = Math.round(annualized * 100) / 100;
      }
    }
  }

  const unrealizedPct =
    summary?.totals?.unrealizedGainPct != null && Number.isFinite(Number(summary.totals.unrealizedGainPct))
      ? Math.round(Number(summary.totals.unrealizedGainPct) * 100) / 100
      : null;

  const portfolioAvgPct = snapshotAnnualizedPct ?? unrealizedPct;
  // Default expected price/capital return: if portfolio avg is positive & reasonable (2%..25%), use it; otherwise 7% baseline
  const defaultAnnualReturnPct =
    portfolioAvgPct != null && portfolioAvgPct >= 2 && portfolioAvgPct <= 25
      ? Number(portfolioAvgPct.toFixed(1))
      : 7.0;

  // Forward dividend yield from live holdings/payouts
  const liveExpectedAnnualDividend = Math.max(
    0,
    Number(dividends?.totals?.expectedNextYear || 0)
  );
  const rawForwardYield = Number(dividends?.totals?.portfolioForwardYieldPct || 0);
  const defaultDividendYieldPct =
    Number.isFinite(rawForwardYield) && rawForwardYield > 0
      ? Math.round(rawForwardYield * 100) / 100
      : startingBalance > 0 && liveExpectedAnnualDividend > 0
      ? Math.round(((liveExpectedAnnualDividend / startingBalance) * 100) * 100) / 100
      : 0;

  // Estimate yearly contribution from active recurring purchases * 12, or current year registered contributions
  let recurringAnnual = 0;
  for (const item of recurring?.allItems || []) {
    if (item.isActive) {
      recurringAnnual += Number(item.estimatedMonthly || 0) * 12;
    }
  }

  const currentYear = String(new Date().getFullYear());
  let currentYearRegistered = 0;
  for (const g of contributions?.byType || []) {
    currentYearRegistered += Number(g?.byYearMap?.[currentYear]?.contributions || 0);
  }

  const defaultAnnualContribution = Math.round(
    recurringAnnual > 0 ? recurringAnnual : currentYearRegistered > 0 ? currentYearRegistered : 12000
  );

  return {
    startingBalance: Math.round(startingBalance * 100) / 100,
    portfolioAvgPct,
    unrealizedPct,
    snapshotAnnualizedPct,
    defaultAnnualReturnPct,
    defaultDividendYieldPct,
    liveExpectedAnnualDividend: Math.round(liveExpectedAnnualDividend * 100) / 100,
    defaultAnnualContribution,
    recurringAnnual: Math.round(recurringAnnual),
    currentYearRegistered: Math.round(currentYearRegistered),
  };
}

/** The first year the projected value reaches `goal`, or null within the years shown. */
export function yearGoalReached(schedule = [], goal = 0) {
  if (!(goal > 0)) return null;
  return schedule.find((row) => row.endingBalance >= goal)?.year ?? null;
}

/**
 * What to add each month, with the other assumptions unchanged, to reach `goal` in `years`.
 * 0 when it is reached without adding anything; null when out of reach.
 */
export function monthlyNeededForGoal({ goal = 0, years = 1, ...assumptions } = {}) {
  if (!(goal > 0)) return null;
  const valueWith = (monthly) =>
    buildReturnProjection({ ...assumptions, annualContribution: monthly * 12, maxYears: years })
      .schedule.at(-1).endingBalance;
  if (valueWith(0) >= goal) return 0;
  let low = 0;
  let high = 1000;
  while (valueWith(high) < goal) {
    high *= 4;
    if (high > 1e8) return null;
  }
  for (let i = 0; i < 50; i += 1) {
    const mid = (low + high) / 2;
    if (valueWith(mid) >= goal) high = mid;
    else low = mid;
  }
  return Math.ceil(high);
}
