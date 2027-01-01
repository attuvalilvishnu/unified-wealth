import { getTfsaAnnualLimit } from './contributionLimits';

export const PROJECTION_MILESTONES = [5, 10, 20, 30, 40];

/**
 * Computes future value schedule year-by-year from year 0 to maxYears (1..50, default 40).
 * Money goes in monthly and grows at exactly the yearly return (or, with `compounding: 'annual'`,
 * once a year); also expected dividend yield (with DRIP toggle),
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
  // 'monthly': spread through the year; 'yearStart': all of it at the start of each year
  contributionTiming = 'monthly',
  // Optional amount for each year (index 0 = year 1), in place of the steady amount
  contributionsByYear = null,
  // Optional government grants for each year (an RESP's CESG): they go in with the money put in,
  // but are not money put in
  grantsByYear = null,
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
  let cumulativeGrants = 0;

  for (let yr = 1; yr <= years; yr += 1) {
    const yearStart = balance;
    const yearlyContrib = Array.isArray(contributionsByYear)
      ? Math.max(0, Number(contributionsByYear[yr - 1]) || 0)
      : baseAnnualContrib * Math.pow(1 + contribStep, yr - 1);
    const yearlyGrant = Array.isArray(grantsByYear) ? Math.max(0, Number(grantsByYear[yr - 1]) || 0) : 0;
    const yearlyIn = yearlyContrib + yearlyGrant;

    if (compounding === 'annual') {
      const growth = (balance + yearlyIn) * effectiveAnnualRate;
      balance = balance + yearlyIn + growth;
      cumulativeContribs += yearlyContrib;
      cumulativeGrants += yearlyGrant;
      cumulativeGrowth += growth;
    } else {
      // The monthly rate that compounds to exactly the yearly return: 7% a year is 7%, not 7.23%
      const monthlyRate = Math.pow(1 + effectiveAnnualRate, 1 / 12) - 1;
      const atStart = contributionTiming === 'yearStart';
      const monthlyContrib = atStart ? 0 : yearlyIn / 12;
      if (atStart) balance += yearlyIn;
      for (let m = 0; m < 12; m += 1) {
        balance = (balance + monthlyContrib) * (1 + monthlyRate);
      }
      cumulativeContribs += yearlyContrib;
      cumulativeGrants += yearlyGrant;
      cumulativeGrowth = balance - cumulativeContribs - cumulativeGrants;
    }

    const yearlyDividend = Math.max(0, balance * divYieldRate);
    cumulativeDividends += yearlyDividend;

    schedule.push({
      year: yr,
      startingBalance: yearStart,
      yearlyContribution: yearlyContrib,
      yearlyGrant,
      yearlyGrowth: balance - yearStart - yearlyIn,
      yearlyDividend,
      endingBalance: balance,
      cumulativeContributions: cumulativeContribs,
      cumulativeGrowth,
      cumulativeDividends,
      cumulativeGrants,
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
export function monthlyNeededForGoal({ goal = 0, years = 1, every = 'month', ...assumptions } = {}) {
  if (!(goal > 0)) return null;
  // `every: 'year'` gives the amount to add at the start of each year instead
  const yearly = every === 'year';
  const valueWith = (amount) =>
    buildReturnProjection({
      ...assumptions,
      annualContribution: yearly ? amount : amount * 12,
      contributionTiming: yearly ? 'yearStart' : 'monthly',
      maxYears: years,
    }).schedule.at(-1).endingBalance;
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

export const SPLIT_ACCOUNTS = ['TFSA', 'RRSP', 'FHSA', 'RESP', 'Other'];
// The latest TFSA limit the CRA has announced (from the limits table)
const TFSA_YEARLY_ROOM_CAD = getTfsaAnnualLimit(new Date().getFullYear());
const FHSA_YEARLY_ROOM_CAD = 8000;
const FHSA_CARRY_MAX_CAD = 8000;
// RESP, from canada.ca: $50,000 lifetime per child; the basic CESG is 20% of what goes in, at
// most $500 a year ($2,500 put in) and $7,200 in a lifetime
// https://www.canada.ca/en/revenue-agency/services/tax/individuals/topics/registered-education-savings-plans-resps/canada-education-savings-programs-cesp/canada-education-savings-grant-cesg.html
export const RESP_LIFETIME = 50000;
export const RESP_GRANT = { rate: 0.2, yearlyMax: 500, lifetimeMax: 7200 };

/**
 * Splits each year's money across accounts: FHSA first (up to its room and the lifetime
 * limit), then RESP (up to its $50,000 lifetime limit), then RRSP (up to its room), the rest to
 * TFSA (up to its room), and anything over the limits to a regular account ("Other").
 * `room` is this year's room left: { tfsa, rrsp, fhsa, fhsaLifetime, respLifetime }; null means
 * not known.
 * After this year TFSA gets the latest CRA limit a year plus what was not used, FHSA $8,000 a year plus up
 * to $8,000 not used, and RRSP is assumed to have room for the plan (it depends on income).
 * `withNextYear`: the first 12 months reach mostly into next year, so they also get next
 * year's new room (and RRSP is not held to this year's room alone).
 */
export function allocateByAccount({
  totals = [],
  fhsaPlan = 0,
  rrspPlan = 0,
  respPlan = 0,
  room = {},
  withNextYear = false,
  // CAD for one unit of the amounts: 1 in CAD, the exchange rate when they are in USD. The
  // limits are the CRA's, in CAD, so they are turned into the amounts' currency
  usdToCad = 1,
} = {}) {
  const out = { TFSA: [], RRSP: [], FHSA: [], RESP: [], Other: [] };
  const amount = (value) => Math.max(0, Number(value) || 0);
  const scale = Number(usdToCad) > 0 ? Number(usdToCad) : 1;
  const TFSA_YEARLY_ROOM = TFSA_YEARLY_ROOM_CAD / scale;
  const FHSA_YEARLY_ROOM = FHSA_YEARLY_ROOM_CAD / scale;
  const FHSA_CARRY_MAX = FHSA_CARRY_MAX_CAD / scale;
  let fhsaLifetimeLeft = room.fhsaLifetime == null ? 40000 / scale : amount(room.fhsaLifetime);
  let respLifetimeLeft = room.respLifetime == null ? RESP_LIFETIME / scale : amount(room.respLifetime);
  let fhsaCarry = 0;
  let tfsaCarry = 0;
  totals.forEach((rawTotal, index) => {
    const total = amount(rawTotal);
    const first = index === 0;

    const fhsaRoom = Math.min(
      fhsaLifetimeLeft,
      first
        ? (room.fhsa == null ? FHSA_YEARLY_ROOM : amount(room.fhsa)) + (withNextYear ? FHSA_YEARLY_ROOM : 0)
        : FHSA_YEARLY_ROOM + fhsaCarry
    );
    const fhsa = Math.min(amount(fhsaPlan), fhsaRoom, total);
    fhsaCarry = Math.min(FHSA_CARRY_MAX, Math.max(0, fhsaRoom - fhsa));
    fhsaLifetimeLeft -= fhsa;

    const resp = Math.min(amount(respPlan), respLifetimeLeft, total - fhsa);
    respLifetimeLeft -= resp;

    const rrspRoom = first && room.rrsp != null && !withNextYear ? amount(room.rrsp) : Infinity;
    const rrsp = Math.min(amount(rrspPlan), rrspRoom, total - fhsa - resp);

    const tfsaRoom = first
      ? (room.tfsa == null ? TFSA_YEARLY_ROOM : amount(room.tfsa)) + (withNextYear ? TFSA_YEARLY_ROOM : 0)
      : TFSA_YEARLY_ROOM + tfsaCarry;
    const tfsa = Math.min(total - fhsa - resp - rrsp, tfsaRoom);
    tfsaCarry = tfsaRoom - tfsa;

    out.FHSA.push(fhsa);
    out.RESP.push(resp);
    out.RRSP.push(rrsp);
    out.TFSA.push(tfsa);
    out.Other.push(Math.max(0, total - fhsa - resp - rrsp - tfsa));
  });
  return out;
}

/**
 * The basic CESG on each year's RESP money: 20%, at most $500 a year, until the lifetime grant
 * left (`grantsLeft`, $7,200 less what was already paid) runs out. It also ends the year the
 * child turns 17, which this does not know.
 */
export function respGrantsByYear(amounts = [], grantsLeft = RESP_GRANT.lifetimeMax, usdToCad = 1) {
  // The grant's limits are in CAD: in the amounts' currency when they are in USD
  const scale = Number(usdToCad) > 0 ? Number(usdToCad) : 1;
  let left = Math.max(0, Number(grantsLeft) || 0);
  return amounts.map((value) => {
    const grant = Math.min(Math.max(0, Number(value) || 0) * RESP_GRANT.rate, RESP_GRANT.yearlyMax / scale, left);
    left -= grant;
    return grant;
  });
}

/** The yearly amounts a plan adds, the same way buildReturnProjection steps them up. */
export function yearlyAmounts({ annualContribution = 0, contributionGrowthPct = 0, years = 1 } = {}) {
  const step = (Number(contributionGrowthPct) || 0) / 100;
  return Array.from({ length: years }, (_, i) => Math.max(0, Number(annualContribution) || 0) * Math.pow(1 + step, i));
}

/**
 * The projection for each account, and their sum. `starts` is today's value in each account;
 * `perAccount` can give an account its own return and dividend yield, since each holds
 * different investments.
 */
export function buildSplitProjection({
  starts = {},
  fhsaPlan = 0,
  rrspPlan = 0,
  respPlan = 0,
  room = {},
  withNextYear = false,
  perAccount = {},
  maxYears = 20,
  usdToCad = 1,
  ...assumptions
} = {}) {
  const years = Math.max(1, Math.min(50, Math.round(Number(maxYears) || 20)));
  const totals = yearlyAmounts({ ...assumptions, years });
  const amounts = allocateByAccount({ totals, fhsaPlan, rrspPlan, respPlan, room, withNextYear, usdToCad });
  const scale = Number(usdToCad) > 0 ? Number(usdToCad) : 1;
  const grants = respGrantsByYear(amounts.RESP, room.respGrantsLeft ?? RESP_GRANT.lifetimeMax / scale, usdToCad);
  const byAccount = {};
  for (const name of SPLIT_ACCOUNTS) {
    byAccount[name] = buildReturnProjection({
      ...assumptions,
      ...(perAccount[name] || {}),
      startingBalance: Number(starts[name]) || 0,
      contributionsByYear: amounts[name],
      grantsByYear: name === 'RESP' ? grants : null,
      maxYears: years,
    }).schedule;
  }
  const schedule = byAccount.TFSA.map((row, i) => {
    const sum = (field) => SPLIT_ACCOUNTS.reduce((acc, name) => acc + byAccount[name][i][field], 0);
    return {
      year: row.year,
      yearlyContribution: sum('yearlyContribution'),
      yearlyDividend: sum('yearlyDividend'),
      endingBalance: sum('endingBalance'),
      cumulativeContributions: sum('cumulativeContributions'),
      cumulativeDividends: sum('cumulativeDividends'),
      cumulativeGrants: sum('cumulativeGrants'),
    };
  });
  return { schedule, byAccount, amounts, grants };
}
