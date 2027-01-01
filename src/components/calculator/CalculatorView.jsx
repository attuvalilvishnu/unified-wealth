'use client';

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';
import { PageHeader } from '@/components/common/PageHeader';
import { BrokerageTabs } from '@/components/common/BrokerageTabs';
import { FilterPillDropdown } from '@/components/common/FilterPillDropdown';
import { usePreferences } from '@/components/layout/PreferencesContext';
import { listBrokerages } from '@/lib/portfolio/brokerages';
import { milestoneName, VALUE_MILESTONES } from '@/lib/portfolio/valueMilestones';
import { buildPortfolioSummary, computeInvestmentReturn } from '@/lib/portfolio/calculator';
import {
  buildContributionRoom,
  getRrspDollarLimit,
  getRoomOverridesServerSnapshot,
  getRoomOverridesSnapshot,
  subscribeRoomOverrides,
} from '@/lib/portfolio/contributionLimits';
import { buildRegisteredContributions, normalizeRegisteredType } from '@/lib/portfolio/contributions';
import { buildDividendAnalytics } from '@/lib/portfolio/dividends';
import { detectRecurringPurchases } from '@/lib/portfolio/recurringPurchases';
import {
  SPLIT_ACCOUNTS,
  RESP_GRANT,
  allocateByAccount,
  buildReturnProjection,
  buildSplitProjection,
  deriveCalculatorDefaults,
  monthlyNeededForGoal,
  yearGoalReached,
} from '@/lib/portfolio/projectionCalculator';
import { formatCurrency, formatEstimate, HIDDEN_AMOUNT } from '@/utils/format';
import { PlanSheet } from './PlanSheet';
import { SAVED_PLAN_FIELDS, cleanCalculatorPlan, planInCurrency } from '@/lib/portfolio/calculatorPlan';
import { historySpan } from '@/lib/portfolio/savedMixes';
import { ProjectionChart } from './ProjectionChart';
import styles from './CalculatorView.module.css';

const RETURN_PRESETS = [
  { value: 5, label: 'Careful' },
  { value: 7, label: 'Balanced' },
  { value: 9, label: 'Growth' },
];
const YEAR_PRESETS = [5, 10, 20, 30, 40];
const GOAL_PRESETS = [
  { value: 500_000, label: '500K' },
  { value: 1_000_000, label: '1M' },
  { value: 2_000_000, label: '2M' },
  { value: 5_000_000, label: '5M' },
];
const MILESTONES = [5, 10, 20, 30, 40, 50];
/**
 * Each value milestone: reached already, the first year the plan's value is at it or over, or,
 * for the first one past the plan's years, not within them. Those further out are left off.
 */
export function valueMilestones(schedule, years) {
  const out = [];
  const now = schedule[0]?.endingBalance || 0;
  for (const value of VALUE_MILESTONES) {
    if (now >= value) {
      out.push({ value, reached: true });
      continue;
    }
    const row = schedule.find((r) => r.year >= 1 && r.year <= years && r.endingBalance >= value);
    out.push({ value, year: row ? row.year : null });
    if (!row) break;
  }
  return out;
}
const BALANCED = 7;
const SPLIT_TYPES = ['TFSA', 'RRSP', 'FHSA', 'RESP'];
const ACCOUNT_NAMES = { TFSA: 'TFSA', RRSP: 'RRSP', FHSA: 'FHSA', RESP: 'RESP', Other: 'Regular' };
// Each account keeps its colour, whichever are shown
const ACCOUNT_COLOURS = { TFSA: 1, RRSP: 2, FHSA: 3, Other: 4, RESP: 5 };
// $2,500 a year earns the most basic grant: $500
const RESP_GRANT_YEARLY = 2500;

/** TFSA, RRSP, FHSA, or Other for everything else. */
function splitTypeOf(account) {
  const type = normalizeRegisteredType(account.accountType);
  return SPLIT_TYPES.includes(type) ? type : 'Other';
}

function isAccountOfType(account, type) {
  return String(account.accountType || '').toUpperCase().includes(type);
}

/** How much bigger the value is than what went in: +165% */
function percentChange(value, putIn) {
  const pct = Math.round(((value - putIn) / putIn) * 100);
  return `${pct >= 0 ? '+' : ''}${pct.toLocaleString('en-CA')}%`;
}

/** A number typed in a box: empty while being typed, never below `min`. */
function readNumber(text, min = 0) {
  if (text === '') return '';
  const value = Number(text);
  return Number.isFinite(value) ? Math.max(min, value) : '';
}

/** Saved mixes, those made for this kind of account first, then those for all, then the rest. */
function mixesFirstFor(mixes, type) {
  const rank = (m) => (m.account === type ? 0 : m.account === 'ALL' ? 1 : 2);
  return [...mixes].sort((a, b) => rank(a) - rank(b));
}

const monthName = (month) =>
  month
    ? new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(
        new Date(`${month}-01T00:00:00Z`)
      )
    : null;

/** Where a return from a saved mix comes from, and why a short past is a weak guide. */
function MixReturnNote({ mix, years }) {
  const short = mix.months < 120;
  const span = historySpan(mix.months);
  const when = mix.from && mix.to ? ` (${monthName(mix.from)} to ${monthName(mix.to)})` : '';
  return (
    <span className={`${styles.hint} ${short ? styles.mixWarn : ''}`} role="note">
      {mix.name}: what it made a year over {span}
      {when}, dividends in.{' '}
      {short
        ? `That is a short stretch, ${mix.months < 60 ? 'mostly one kind of market, ' : ''}and the next ${years} years can be far from it. A lower return is the safer plan.`
        : 'The past is a guide, not a promise.'}
    </span>
  );
}

// Without recurring buys or contributions this year, Add starts empty; this is offered instead.
const SUGGESTED_MONTHLY = 1000;

export function CalculatorView({
  accounts = [],
  holdings = [],
  transactions = [],
  contributionEntries = [],
  fxRate = null,
  savedPlans = {},
  // Mixes saved from Compare mixes: a return to take for the plan, or for one account
  savedMixes = [],
  // A saved mix to use now, from Compare mixes ({ mix, at }): its return goes in, and the plan opens
  mixToUse = null,
  // On the Plan page: its title and its tabs
  title = 'Calculator',
  tabs = null,
  // On the Plan page: told the plan's years and what it adds to each kind of account, in CAD
  onPlan = null,
}) {
  const { displayCurrency, hideBalances, recurringStatus } = usePreferences();
  const [broker, setBroker] = useState('ALL');
  const [accountType, setAccountType] = useState('ALL');
  const [showEveryYear, setShowEveryYear] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [planOpen, setPlanOpen] = useState(false);
  const closePlan = useCallback(() => setPlanOpen(false), []);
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
      recurring: detectRecurringPurchases(scoped.transactions, { statuses: recurringStatus }),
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
      monthly:
        defaults.recurringAnnual > 0 || defaults.currentYearRegistered > 0
          ? Math.round(defaults.defaultAnnualContribution / 12)
          : 0,
      monthlySource:
        defaults.recurringAnnual > 0
          ? 'your recurring buys'
          : defaults.currentYearRegistered > 0
            ? 'what you added this year'
            : null,
      dividendYieldPct: defaults.defaultDividendYieldPct,
      yearlyReturnPct: yours,
    };
  }, [scoped, scope, contributionEntries, fxRate, displayCurrency, recurringStatus]);

  // Today's value, dividend yield and return so far in each account, for splitting the plan
  const accountLive = useMemo(() => {
    const result = {};
    // What has gone into each registered account so far (the same figures as the room limits)
    const contributed = buildRegisteredContributions({
      accounts: scoped.accounts,
      transactions: scoped.transactions,
      manualEntries: scope === 'ALL' ? contributionEntries : [],
      fxRate,
      targetCurrency: displayCurrency,
    });
    for (const name of SPLIT_ACCOUNTS) {
      const chosen = scoped.accounts.filter((a) => splitTypeOf(a) === name);
      const ids = new Set(chosen.map((a) => a.id));
      const inType = (item) => ids.has(item.accountId);
      const holdingsIn = scoped.holdings.filter(inType);
      const transactionsIn = scoped.transactions.filter(inType);
      const summary = buildPortfolioSummary({ holdings: holdingsIn, accounts: chosen, fxRate, displayCurrency });
      const { defaultDividendYieldPct } = deriveCalculatorDefaults({
        summary,
        dividends: buildDividendAnalytics({ transactions: transactionsIn, holdings: holdingsIn, fxRate, displayCurrency }),
      });
      const { estimate, yearlyPct } = computeInvestmentReturn({
        accounts: chosen,
        holdings: holdingsIn,
        transactions: transactionsIn,
        fxRate,
        displayCurrency,
      });
      const balance = Math.max(0, Number(summary?.totals?.totalPortfolioDisplay) || 0);
      const group = contributed.byType?.find((g) => g.accountType === name);
      const deposits = Number(estimate?.netExternalFlows);
      const registeredIn = group
        ? Math.max(0, (Number(group.totalContributions) || 0) + (Number(group.totalTransfers) || 0))
        : 0;
      result[name] = {
        has: chosen.length > 0,
        balance,
        // Registered: contributions and transfers in; otherwise net deposits; today's value
        // when nothing is on record
        putIn:
          registeredIn > 0
            ? registeredIn
            : Number.isFinite(deposits) && deposits > 0
              ? deposits
              : balance,
        dividendYieldPct: defaultDividendYieldPct,
        yearlyReturnPct: estimate && Number.isFinite(yearlyPct) ? Number(yearlyPct.toFixed(1)) : null,
      };
    }
    return result;
  }, [scoped, scope, contributionEntries, fxRate, displayCurrency]);

  // From July on, most of the next 12 months fall in next year, which brings new room
  const [withNextYear] = useState(() => new Date().getMonth() >= 6);

  // Room left this year, from CRA documents (or an estimate); it is the person's, across brokerages
  const roomOverrides = useSyncExternalStore(
    subscribeRoomOverrides,
    getRoomOverridesSnapshot,
    getRoomOverridesServerSnapshot
  );
  const room = useMemo(() => {
    const contributions = buildRegisteredContributions({
      accounts,
      transactions,
      manualEntries: contributionEntries,
      fxRate,
      targetCurrency: displayCurrency,
    });
    const list = buildContributionRoom({
      contributions,
      overrides: roomOverrides,
      fxRate,
      targetCurrency: displayCurrency,
    });
    const of = (type) => list.find((item) => item.accountType === type) || {};
    const thisYear = (type) => (of(type).remaining == null ? null : Math.round(of(type).remaining));
    return {
      tfsa: thisYear('TFSA'),
      rrsp: thisYear('RRSP'),
      fhsa: thisYear('FHSA'),
      fhsaLifetime: of('FHSA').lifetimeRemaining == null ? null : Math.round(of('FHSA').lifetimeRemaining),
      rrspContributed: Math.round(Number(of('RRSP').contributed) || 0),
      respLifetime: of('RESP').lifetimeRemaining == null ? null : Math.round(of('RESP').lifetimeRemaining),
      // The lifetime basic grant less the grants already paid
      respGrantsLeft: Math.max(
        0,
        RESP_GRANT.lifetimeMax -
          (Number(contributions.byType?.find((g) => g.accountType === 'RESP')?.totalGrants) || 0)
      ),
    };
  }, [accounts, transactions, contributionEntries, fxRate, displayCurrency, roomOverrides]);

  // What the user changed, kept per accounts shown and currency (typed in the currency shown)
  const [changes, setChanges] = useState({});
  const key = `${scope}:${displayCurrency}`;
  const changed = changes[key] || {};
  // Saved choices for these accounts; never today's value or dividend yield, which come from the portfolio.
  // One plan for both currencies, saved in CAD (as the plans saved before were) and shown in USD on request
  const planRate = displayCurrency === 'USD' ? Number(fxRate?.rate) || 1 : 1;
  const savedKey = `${scope}:CAD`;
  const [saved, setSaved] = useState(savedPlans || {});
  const savedPlanCad = saved[savedKey] || null;
  const savedPlan = useMemo(() => planInCurrency(savedPlanCad, planRate), [savedPlanCad, planRate]);
  const [saveState, setSaveState] = useState('idle');
  // What each field would be without a change: the saved plan, or else the default
  const fallbacks = {};
  const pick = (field, fallback) => {
    fallbacks[field] = fallback;
    if (changed[field] !== undefined) return changed[field];
    if (savedPlan && savedPlan[field] !== undefined) return savedPlan[field];
    return fallback;
  };
  const set = (field, value) => {
    setSaveState('idle');
    setChanges((prev) => ({ ...prev, [key]: { ...(prev[key] || {}), [field]: value } }));
  };
  // Back to the portfolio's numbers, with the saved plan (or the defaults) for the rest
  const resetPlan = () => {
    setSaveState('idle');
    setChanges((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };
  const storePlan = async (plan, { closeAfter = false } = {}) => {
    setSaveState('saving');
    try {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ calculatorPlan: { key: savedKey, plan } }),
      });
      if (!res.ok) throw new Error('save failed');
      const { calculatorPlan } = await res.json();
      setSaved((prev) => {
        const next = { ...prev };
        if (calculatorPlan) next[savedKey] = calculatorPlan;
        else delete next[savedKey];
        return next;
      });
      // What was saved is no longer a change; today's value and yield stay as tried
      setChanges((prev) => {
        const left = { ...(prev[key] || {}) };
        SAVED_PLAN_FIELDS.forEach((field) => delete left[field]);
        return { ...prev, [key]: left };
      });
      setSaveState(calculatorPlan ? 'saved' : 'cleared');
      if (closeAfter) setPlanOpen(false);
    } catch {
      setSaveState('failed');
    }
  };
  const savePlan = () => {
    const chosen = {};
    SAVED_PLAN_FIELDS.forEach((field) => {
      if (changedFields.includes(field)) chosen[field] = changed[field];
    });
    // An emptied goal box means no goal
    // What was changed, into CAD; what was not stays as saved
    const plan = { ...(savedPlanCad || {}), ...planInCurrency(chosen, planRate, { toCad: true }) };
    if (changedFields.includes('goal') && changed.goal === '') delete plan.goal;
    storePlan(cleanCalculatorPlan(plan), { closeAfter: true });
  };
  const clearSavedPlan = () => storePlan(null);

  const startingBalance = pick('startingBalance', live.balance);
  const addEvery = pick('addEvery', 'year');
  const byYear = addEvery === 'year';
  const monthly = pick('monthly', live.monthly);
  const yearly = pick('yearly', live.monthly * 12);
  const amount = byYear ? yearly : monthly;
  const yearlyAdded = byYear ? Number(yearly) || 0 : (Number(monthly) || 0) * 12;
  // Switching carries the amount over: $500 a month becomes $6,000 a year
  const chooseAddEvery = (every) => {
    if (every === addEvery) return;
    set('addEvery', every);
    if (every === 'year') set('yearly', Math.round((Number(monthly) || 0) * 12));
    else set('monthly', Math.round((Number(yearly) || 0) / 12));
  };
  const returnPct = pick('returnPct', BALANCED);
  // The saved mix a return came from, while the return is still the mix's
  const mixFor = (mixField, value) => {
    const id = pick(mixField, '');
    const mix = id ? savedMixes.find((m) => m.id === id) : null;
    return mix && Number(value) === mix.returnPct ? mix : null;
  };
  const returnMix = mixFor('returnMix', returnPct);
  const setReturn = (value, mix = null) => {
    set('returnPct', value);
    set('returnMix', mix ? mix.id : '');
  };
  const years = pick('years', 20);
  const goal = pick('goal', '');
  const dividendYieldPct = pick('dividendYieldPct', live.dividendYieldPct);
  const reinvestDividends = pick('reinvestDividends', true);
  const raisePct = pick('raisePct', 0);
  const exact = pick('exactAmounts', false);
  // Amounts years from now are estimates, so they read rounded unless exact ones are asked for
  const est = (value) =>
    hideBalances ? HIDDEN_AMOUNT : exact ? whole(value) : formatEstimate(value, displayCurrency);
  const canSplit = accountType === 'ALL';
  const split = canSplit && pick('splitByAccount', false);
  const fhsaYearly = pick(
    'fhsaYearly',
    accountLive.FHSA.has && (room.fhsaLifetime == null || room.fhsaLifetime > 0) ? Math.round(8000 / planRate) : 0
  );
  const rrspYearly = pick('rrspYearly', accountLive.RRSP.has ? room.rrspContributed : 0);
  const respYearly = pick(
    'respYearly',
    accountLive.RESP.has && (room.respLifetime == null || room.respLifetime > 0) ? Math.round(RESP_GRANT_YEARLY / planRate) : 0
  );
  const planned = { FHSA: fhsaYearly, RRSP: rrspYearly, RESP: respYearly };
  const accountReturn = {
    TFSA: pick('tfsaReturnPct', null),
    RRSP: pick('rrspReturnPct', null),
    FHSA: pick('fhsaReturnPct', null),
    RESP: pick('respReturnPct', null),
  };
  // A mix sent from Compare mixes: one made for a kind of account sets that account's return in
  // the split, any other the plan's return. Done once for each time it is sent.
  const [mixUsedAt, setMixUsedAt] = useState(null);
  if (mixToUse && mixToUse.at !== mixUsedAt) {
    setMixUsedAt(mixToUse.at);
    const { mix } = mixToUse;
    if (canSplit && SPLIT_TYPES.includes(mix.account)) {
      const field = `${mix.account.toLowerCase()}Return`;
      set('splitByAccount', true);
      set(`${field}Pct`, mix.returnPct);
      set(`${field}Mix`, mix.id);
      if (mix.account === 'RESP' && !(Number(respYearly) > 0)) set('respYearly', Math.round(RESP_GRANT_YEARLY / planRate));
    } else {
      setReturn(mix.returnPct, mix);
    }
    setPlanOpen(true);
  }
  const todaysDollars = pick('todaysDollars', false);
  const inflationPct = pick('inflationPct', 2);

  // Only a value that differs from the saved plan (or the default) counts as a change, so
  // typing the same number back is not one
  const sameValue = (a, b) => {
    const empty = (v) => v === '' || v === null || v === undefined;
    if (empty(a) || empty(b)) return empty(a) && empty(b);
    if (typeof a === 'boolean' || typeof b === 'boolean' || typeof a === 'string' && Number.isNaN(Number(a))) {
      return a === b;
    }
    return Math.abs(Number(a) - Number(b)) < 0.005;
  };
  const baseline = (field) =>
    savedPlan && savedPlan[field] !== undefined ? savedPlan[field] : fallbacks[field];
  const changedFields = Object.keys(changed).filter((field) => !sameValue(changed[field], baseline(field)));
  const unsaved = changedFields.length > 0;
  const savable = changedFields.some((field) => SAVED_PLAN_FIELDS.includes(field));

  // Dividends are part of the expected return, so the price grows by the rest.
  const assumptions = {
    startingBalance: Number(startingBalance) || 0,
    annualReturnPct: (Number(returnPct) || 0) - (reinvestDividends ? Number(dividendYieldPct) || 0 : 0),
    dividendYieldPct: Number(dividendYieldPct) || 0,
    reinvestDividends,
    contributionGrowthPct: Number(raisePct) || 0,
    adjustForInflation: todaysDollars,
    inflationPct: Number(inflationPct) || 0,
    contributionTiming: byYear ? 'yearStart' : 'monthly',
  };
  const yearsShown = Math.max(1, Math.min(50, Math.round(Number(years) || 1)));
  // Split: each account gets its share of the money and grows at its own return
  const splitInputs = () => {
    const total = Number(startingBalance) || 0;
    const scale = live.balance > 0 ? total / live.balance : 0;
    const yieldScale = live.dividendYieldPct > 0 ? (Number(dividendYieldPct) || 0) / live.dividendYieldPct : 1;
    // Some dividend records name no account, so scale the accounts' yields to add up to the
    // portfolio's dividends
    const weighted = SPLIT_ACCOUNTS.reduce(
      (sum, name) => sum + accountLive[name].dividendYieldPct * accountLive[name].balance,
      0
    );
    const wholeDividends = live.dividendYieldPct * live.balance;
    // Dividends tied to no account are spread across the accounts by their value
    const untiedYield = live.balance > 0 ? Math.max(0, wholeDividends - weighted) / live.balance : 0;
    // Never more than the portfolio's own dividends
    const cap = weighted > wholeDividends && weighted > 0 ? wholeDividends / weighted : 1;
    const starts = {};
    const perAccount = {};
    for (const name of SPLIT_ACCOUNTS) {
      starts[name] = live.balance > 0 ? accountLive[name].balance * scale : name === 'Other' ? total : 0;
      const yieldPct =
        live.dividendYieldPct > 0
          ? (accountLive[name].dividendYieldPct * cap + untiedYield) * yieldScale
          : Number(dividendYieldPct) || 0;
      const own = accountReturn[name];
      const totalPct = own === null || own === undefined || own === '' ? Number(returnPct) || 0 : Number(own) || 0;
      perAccount[name] = {
        annualReturnPct: totalPct - (reinvestDividends ? yieldPct : 0),
        dividendYieldPct: yieldPct,
      };
    }
    return {
      starts,
      perAccount,
      fhsaPlan: Number(fhsaYearly) || 0,
      rrspPlan: Number(rrspYearly) || 0,
      respPlan: Number(respYearly) || 0,
      room,
      withNextYear,
      // The account limits are in CAD; the amounts here are in the currency shown
      usdToCad: planRate,
    };
  };
  const project = (maxYears) =>
    split
      ? buildSplitProjection({ ...assumptions, ...splitInputs(), annualContribution: yearlyAdded, maxYears })
      : buildReturnProjection({ ...assumptions, annualContribution: yearlyAdded, maxYears });
  const projection = project(yearsShown);
  // Split, with accounts at their own returns: the one return a year that gives the same value
  // for all of it together (RESP grants included), to read next to the plan's
  const blendedPct = useMemo(() => {
    if (!split) return null;
    const target = projection.schedule[yearsShown].endingBalance;
    const valueAt = (pct) =>
      buildReturnProjection({
        ...assumptions,
        annualReturnPct: pct - (assumptions.reinvestDividends ? assumptions.dividendYieldPct : 0),
        annualContribution: yearlyAdded,
        maxYears: yearsShown,
      }).schedule[yearsShown].endingBalance;
    let low = -50;
    let high = 100;
    if (!(valueAt(low) <= target && valueAt(high) >= target)) return null;
    for (let i = 0; i < 40; i += 1) {
      const mid = (low + high) / 2;
      if (valueAt(mid) < target) low = mid;
      else high = mid;
    }
    return Math.round(((low + high) / 2) * 10) / 10;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [split, JSON.stringify(projection.schedule[yearsShown]), JSON.stringify(assumptions), yearlyAdded, yearsShown]);
  const ownReturns = split
    ? SPLIT_TYPES.filter((name) => {
        const own = accountReturn[name];
        return own !== null && own !== undefined && own !== '' && projection.byAccount[name][yearsShown].endingBalance >= 0.5;
      })
    : [];

  // For the mixes on the Plan page: the plan's years and, in the first year, what it puts in
  // each kind of account, split by the room as the plan does (also when it isn't shown split).
  // Only for the plan of every brokerage: one brokerage's plan is not the whole picture.
  const toCad = displayCurrency === 'USD' ? Number(fxRate?.rate) || 1 : 1;
  let planForMixes = null;
  if (broker === 'ALL') {
    const firstYear =
      accountType === 'ALL'
        ? allocateByAccount({
            totals: [yearlyAdded],
            fhsaPlan: Number(fhsaYearly) || 0,
            rrspPlan: Number(rrspYearly) || 0,
            respPlan: Number(respYearly) || 0,
            room,
            withNextYear,
            usdToCad: planRate,
          })
        : null;
    const share = (name) => Math.round((firstYear ? firstYear[name][0] : 0) * toCad);
    const only = normalizeRegisteredType(accountType);
    planForMixes = {
      years: yearsShown,
      every: addEvery,
      yearly: Math.round(yearlyAdded * toCad),
      byAccount: firstYear
        ? {
            TFSA: share('TFSA'),
            RRSP: share('RRSP'),
            FHSA: share('FHSA'),
            RESP: share('RESP'),
            TAXABLE: share('Other'),
          }
        : { [SPLIT_TYPES.includes(only) ? only : 'TAXABLE']: Math.round(yearlyAdded * toCad) },
      // Today's value in the plan, when it was changed there from the portfolio's
      start: Math.round((Number(startingBalance) || 0) * toCad),
      scope: accountType,
      // The saved mix the plan's return is from, for where to put new money
      mixId: returnMix?.id || null,
    };
  }
  const planKey = JSON.stringify(planForMixes);
  useEffect(() => {
    if (onPlan) onPlan(JSON.parse(planKey));
  }, [planKey, onPlan]);
  const splitAmounts = split ? projection.amounts : null;
  // The most each account can take in the next 12 months
  const nextYear = new Date().getFullYear() + 1;
  const limitFor = {
    FHSA:
      room.fhsa === null
        ? null
        : Math.min(
            room.fhsa + (withNextYear ? 8000 / planRate : 0),
            room.fhsaLifetime === null ? Infinity : room.fhsaLifetime
          ),
    RRSP: room.rrsp === null ? null : room.rrsp + (withNextYear ? getRrspDollarLimit(nextYear) / planRate : 0),
    RESP: room.respLifetime,
  };
  const overLimit = (name) =>
    split && limitFor[name] != null && (Number(planned[name]) || 0) > limitFor[name] + 0.5;
  const limitErrors = ['FHSA', 'RRSP', 'RESP'].filter(overLimit);
  const overRegistered = splitAmounts ? splitAmounts.Other[0] : 0;
  const firstPeriod = 'in the next 12 months';
  const nextYearNote = withNextYear ? ' + next year’s new room' : '';
  const roomNote = (name, firstYear) => {
    const left = { TFSA: room.tfsa, RRSP: room.rrsp, FHSA: room.fhsa }[name];
    const roomText = left === null ? null : `${whole(left)} room left this year${name === 'RRSP' ? '' : nextYearNote}`;
    if (name === 'FHSA') {
      const lifetime = room.fhsaLifetime === null ? '' : ` · ${whole(room.fhsaLifetime)} left of the $40,000 lifetime limit`;
      return `${roomText || 'Up to $8,000 a year'}${lifetime}. Stops when it’s full.`;
    }
    if (name === 'RESP') {
      const goesIn = splitAmounts ? splitAmounts.RESP[0] : 0;
      const short = goesIn + 0.5 < (Number(respYearly) || 0);
      const grant = Math.min(goesIn * RESP_GRANT.rate, RESP_GRANT.yearlyMax, room.respGrantsLeft);
      const grantText =
        room.respGrantsLeft <= 0
          ? 'The $7,200 lifetime grant is used up'
          : `${short ? `Only ${whole(goesIn)} of your Add reaches it, so the grant` : 'Grant'}: +${whole(grant)} a year on top (20%, up to $500 on $2,500)`;
      const lifetime =
        room.respLifetime === null ? '$50,000 lifetime' : `${whole(room.respLifetime)} left of the $50,000 lifetime limit`;
      return `${grantText} · ${lifetime}. For one child; the grant ends the year they turn 17.`;
    }
    if (name === 'RRSP') {
      if (!roomText) return 'Add your Notice of Assessment to use your real room.';
      return withNextYear
        ? `${roomText}, plus next year’s room. Assumes your room covers your plan.`
        : `${roomText}. Later years assume your room covers it.`;
    }
    return `${roomText || 'Up to $7,000 a year'}.`;
  };
  const end = projection.schedule[yearsShown];
  const putIn = end.cumulativeContributions;
  const growth = end.endingBalance - putIn;
  const goalAmount = Number(goal) || 0;
  const goalYear = yearGoalReached(
    project(50).schedule,
    goalAmount
  );
  const goalMonthly =
    goalAmount > 0 && (goalYear === null || goalYear > yearsShown)
      ? monthlyNeededForGoal({ ...assumptions, goal: goalAmount, years: yearsShown, every: addEvery })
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

  // Which kinds of account the plan counts (shown when the brokerage has kinds to pick)
  const accountsFilter = typesAt(broker).length > 0 && (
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
  );

  return (
    <div className={styles.page}>
      {/* On the Plan page its tabs bar takes the title's place; the accounts filter sits under it */}
      {!tabs && (
        <PageHeader
          title={title}
          subtitle="See what your portfolio could grow to, and what it would pay you each year."
        >
          {accountsFilter}
        </PageHeader>
      )}

      {tabs}
      {tabs && accountsFilter && <div className={styles.planFilters}>{accountsFilter}</div>}

      <BrokerageTabs brokerages={brokerages} value={broker} onChange={handleBrokerChange} />

    <section className={styles.result} aria-label="Where it could be">
        <div className={styles.hero}>
          <div className={styles.heroTop}>
            <span className={styles.heroLabel}>
              In {yearsShown} {yearsShown === 1 ? 'year' : 'years'}
              {todaysDollars && ', in today’s dollars'}
            </span>
            <button
              type="button"
              className={styles.exactBtn}
              aria-pressed={exact}
              onClick={() => set('exactAmounts', !exact)}
            >
              {exact ? 'Rounded' : 'Exact amounts'}
            </button>
          </div>
          <span className={`${styles.heroValue} tabular-nums`}>{est(end.endingBalance)}</span>
          <span className={styles.heroSub}>
            {est(putIn)} put in · {growth >= 0 ? '+' : ''}
            {est(growth)} growth
            {putIn > 0.5 && ` (${percentChange(end.endingBalance, putIn)})`}
          </span>
        </div>

        <button type="button" className={styles.summary} onClick={() => setPlanOpen(true)}>
          <span className={styles.summaryItems}>
            {[
              `${hideBalances ? HIDDEN_AMOUNT : whole(startingBalance)} today`,
              `${hideBalances ? HIDDEN_AMOUNT : whole(amount)} a ${addEvery}`,
              `${Number(returnPct) || 0}%`,
              `${yearsShown} ${yearsShown === 1 ? 'year' : 'years'}`,
              ...(goalAmount > 0 ? [`Goal ${est(goalAmount)}`] : []),
            ].map((item, index) => (
              <span key={item}>
                {index > 0 && <span className={styles.dot} aria-hidden="true">·</span>}
                {item}
              </span>
            ))}
            {unsaved ? (
              <span className={styles.stateTemp}>Not saved</span>
            ) : (
              savedPlan && <span className={styles.stateSaved}>Saved</span>
            )}
          </span>
          <span className={styles.summaryEdit}>
            <SlidersHorizontal size={14} aria-hidden="true" />
            Edit plan
          </span>
        </button>

        <dl className={styles.stats} data-count={goalAmount > 0 ? 2 : 1}>
          <div>
            <dt>Dividends a year then</dt>
            <dd className="tabular-nums">{est(end.yearlyDividend)}</dd>
            <span className={styles.hint}>{est(end.yearlyDividend / 12)} a month</span>
          </div>
          {goalAmount > 0 && (
            <div className={styles.goalStat}>
              <dt>Goal of {est(goalAmount)}</dt>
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
                    ? 'With this plan'
                    : 'Out of reach in these years'
                  : `Add ${est(goalMonthly)} a ${addEvery} to reach it in ${yearsShown} years`}
              </span>
            </div>
          )}
        </dl>

        <ProjectionChart
          schedule={projection.schedule}
          goal={goalAmount}
          formatAmount={est}
          hidden={hideBalances}
        />

        {split && (
          <section className={styles.byAccount} aria-label="By account">
            <h2 className={styles.sectionTitle}>
              By account in {yearsShown} {yearsShown === 1 ? 'year' : 'years'}
            </h2>
            {(() => {
              const rows = SPLIT_ACCOUNTS.map((name) => {
                const row = projection.byAccount[name][yearsShown];
                return {
                  name,
                  colour: `var(--slice-${ACCOUNT_COLOURS[name]})`,
                  value: row.endingBalance,
                  grants: row.cumulativeGrants || 0,
                  dividend: row.yearlyDividend,
                  putIn:
                    accountLive[name].putIn +
                    row.cumulativeContributions -
                    projection.byAccount[name][0].endingBalance,
                };
              }).filter((row) => row.value >= 0.5 || row.putIn >= 0.5);
              const total = rows.reduce((sum, row) => sum + Math.max(0, row.value), 0);
              return (
                <>
                  {total > 0 && (
                    <div className={styles.shareBar} aria-hidden="true">
                      {rows.map((row) => (
                        <span
                          key={row.name}
                          style={{ flexGrow: Math.max(0, row.value) / total, background: row.colour }}
                        />
                      ))}
                    </div>
                  )}
                  <ul
                    className={styles.accountList}
                    data-count={rows.length}
                    style={{ '--columns': rows.length }}
                  >
                    {rows.map((row) => (
                      <li key={row.name} className={styles.accountRow}>
                        <span className={styles.accountName}>
                          <span className={styles.swatch} style={{ background: row.colour }} />
                          {ACCOUNT_NAMES[row.name]}
                        </span>
                        <span className={styles.accountFigures}>
                          <strong className="tabular-nums">{est(row.value)}</strong>
                          <span className={`${styles.hint} tabular-nums`}>{est(row.putIn)} put in</span>
                          {row.grants >= 0.5 && (
                            <span className={`${styles.hint} tabular-nums`}>
                              +{est(row.grants)} in grants
                            </span>
                          )}
                          {row.putIn > 0.5 && (
                            <span
                              className={`${styles.increase} ${row.value < row.putIn ? styles.decrease : ''} tabular-nums`}
                            >
                              {percentChange(row.value, row.putIn)}
                            </span>
                          )}
                        </span>
                        <span className={styles.accountDividends}>
                          <span>Dividends</span>
                          <strong className="tabular-nums">{est(row.dividend)} a year</strong>
                          <span className="tabular-nums">{est(row.dividend / 12)} a month</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              );
            })()}
            <p className={styles.note}>
              {projection.byAccount.RESP[yearsShown].endingBalance >= 0.5 &&
                'RESP grants are counted as they would be paid, not as money you put in. '}
              RRSP and FHSA money goes in before tax. RRSP withdrawals are taxed; FHSA withdrawals
              for a first home are not.
            </p>
          </section>
        )}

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
                  <td>{est(row.endingBalance)}</td>
                  <td>{est(row.cumulativeContributions)}</td>
                  <td>{est(row.yearlyDividend)}</td>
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

        <div className={styles.sectionHead}>
          <h2 className={styles.sectionTitle}>Milestones</h2>
        </div>
        <div className={styles.tableWrap}>
          <table className={`${styles.table} tabular-nums`}>
            <caption className={styles.srOnly}>When the plan reaches each value</caption>
            <thead>
              <tr>
                <th scope="col">Value</th>
                <th scope="col">Reached</th>
              </tr>
            </thead>
            <tbody>
              {valueMilestones(projection.schedule, yearsShown).map((m) => (
                <tr key={m.value}>
                  <th scope="row">{milestoneName(m.value)}</th>
                  <td>
                    {m.reached
                      ? 'Already there'
                      : m.year
                        ? `Year ${m.year} (${new Date().getFullYear() + m.year})`
                        : `Not within ${yearsShown} ${yearsShown === 1 ? 'year' : 'years'}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className={styles.note}>
          An estimate with a steady return; real markets go up and down. Not advice.
        </p>
      </section>

      <PlanSheet
        open={planOpen}
        onClose={closePlan}
        // As wide as the mixes' panel, so the Plan page's panels match
        wide
        title="Your plan"
        action={
          unsaved ? (
            <em className={styles.tagTemp}>Not saved</em>
          ) : (
            savedPlan && <em className={styles.tagSaved}>Saved plan</em>
          )
        }
        footer={
          <>
            <p className={styles.saveNote} role="status">
              {saveState === 'saving' && 'Saving…'}
              {saveState === 'saved' && 'Saved. It’s used on all your devices.'}
              {saveState === 'cleared' && 'Saved plan cleared.'}
              {saveState === 'failed' && 'Could not save. Try again.'}
              {saveState === 'idle' && limitErrors.length > 0 && (
                <span className={styles.errorText}>
                  {limitErrors.length > 2
                    ? `${limitErrors.slice(0, -1).join(', ')} and ${limitErrors.at(-1)}`
                    : limitErrors.join(' and ')}{' '}
                  {limitErrors.length > 1 ? 'are' : 'is'} over the room. Lower it to save.
                </span>
              )}
              {saveState === 'idle' &&
                limitErrors.length === 0 &&
                (unsaved
                  ? 'Changes are only for now until you save.'
                  : 'Change anything to try it out.')}
            </p>
            <div className={styles.footButtons}>
              <button
                type="button"
                className={styles.resetBtn}
                onClick={() => {
                  resetPlan();
                  setPlanOpen(false);
                }}
                disabled={!unsaved}
              >
                Reset
              </button>
              <button
                type="button"
                className={styles.saveBtn}
                onClick={savePlan}
                disabled={!savable || saveState === 'saving' || limitErrors.length > 0}
              >
                Save
              </button>
            </div>
          </>
        }
        live={
          <div className={styles.liveAnswer}>
            <span className={styles.heroLabel}>
              In {yearsShown} {yearsShown === 1 ? 'year' : 'years'}
            </span>
            <span className={`${styles.liveValue} tabular-nums`}>{est(end.endingBalance)}</span>
            <span className={styles.hint}>
              {est(end.yearlyDividend)} dividends a year then
            </span>
          </div>
        }
      >
        <div className={styles.plan}>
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
            <span className={styles.hint}>
                Your portfolio today is {whole(live.balance)}. From your portfolio, so it’s only for now.
              </span>
          </label>

          <div className={styles.field}>
            <span className={styles.label} id="add-label">
              Add
            </span>
            <div className={styles.addRow}>
              <span className={styles.inputWrap}>
                <span className={styles.affix}>$</span>
                <input
                  aria-label={byYear ? 'Add each year' : 'Add each month'}
                  className={styles.input}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  step={byYear ? 500 : 50}
                  value={amount}
                  onChange={(e) => set(byYear ? 'yearly' : 'monthly', readNumber(e.target.value))}
                />
              </span>
              <div className={styles.segments} role="group" aria-label="How often">
                {[
                  ['month', 'Each month'],
                  ['year', 'Each year'],
                ].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    aria-pressed={addEvery === value}
                    className={`${styles.segment} ${addEvery === value ? styles.segmentActive : ''}`}
                    onClick={() => chooseAddEvery(value)}
                  >
                    <strong>{label}</strong>
                  </button>
                ))}
              </div>
            </div>
            {!live.monthlySource && !(Number(amount) > 0) ? (
              // Nothing to go by: no amount until one is typed or the suggestion is picked.
              <span className={styles.hint}>
                Nothing added yet.{' '}
                <button
                  type="button"
                  className={styles.suggest}
                  onClick={() =>
                    set(byYear ? 'yearly' : 'monthly', byYear ? SUGGESTED_MONTHLY * 12 : SUGGESTED_MONTHLY)
                  }
                >
                  Use a suggested{' '}
                  {byYear ? `${whole(SUGGESTED_MONTHLY * 12)} a year` : `${whole(SUGGESTED_MONTHLY)} a month`}
                </button>
              </span>
            ) : (
              <span className={styles.hint}>
                {byYear
                  ? `${
                      live.monthlySource ? `About ${whole(live.monthly * 12)} a year from ${live.monthlySource}. ` : ''
                    }Goes in at the start of each year.`
                  : live.monthlySource
                    ? `About ${whole(live.monthly)} a month from ${live.monthlySource}`
                    : 'Goes in each month.'}
              </span>
            )}
          </div>

          {canSplit && (
            <div className={styles.field}>
              <label className={styles.check}>
                <input
                  type="checkbox"
                  checked={split}
                  onChange={(e) => set('splitByAccount', e.target.checked)}
                />
                Split by account
              </label>
              {split && (
                <div className={styles.split}>
                  {SPLIT_TYPES.filter(
                    // An RESP only for those who have one or plan one
                    (name) => name !== 'RESP' || accountLive.RESP.has || Number(respYearly) > 0
                  ).map((name) => {
                    const isRest = name === 'TFSA';
                    const field = `${name.toLowerCase()}Yearly`;
                    const value = planned[name];
                    const firstYear = splitAmounts ? splitAmounts[name][0] : 0;
                    const returnField = `${name.toLowerCase()}ReturnPct`;
                    const own = accountReturn[name];
                    const madeSoFar = accountLive[name].yearlyReturnPct;
                    return (
                      <div key={name} className={styles.splitRow}>
                        <div className={styles.splitHead}>
                          <span className={styles.splitName}>
                            <strong>{name}</strong>
                            {madeSoFar !== null && (
                              <span className={styles.hint}>Made {madeSoFar}% a year so far</span>
                            )}
                          </span>
                          {savedMixes.length > 0 && (
                            <select
                              className={`${styles.mixSelect} ${mixFor(`${name.toLowerCase()}ReturnMix`, own) ? styles.mixSelectOn : ''}`}
                              title="Take this account's return from a saved mix"
                              aria-label={`${name} return from a saved mix`}
                              value={mixFor(`${name.toLowerCase()}ReturnMix`, own)?.id || ''}
                              onChange={(e) => {
                                const mix = savedMixes.find((m) => m.id === e.target.value);
                                set(returnField, mix ? mix.returnPct : '');
                                set(`${name.toLowerCase()}ReturnMix`, mix ? mix.id : '');
                              }}
                            >
                              <option value="">Return: the plan&rsquo;s</option>
                              {mixesFirstFor(savedMixes, name).map((mix) => (
                                <option key={mix.id} value={mix.id}>
                                  {mix.name} · {mix.returnPct}%
                                  {mix.account && mix.account !== name ? ` (made for ${mix.account === 'ALL' ? 'all accounts' : mix.account})` : ''}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                        <div className={styles.splitInputs}>
                          {isRest ? (
                            <span className={styles.splitRest}>
                              The rest: <strong>{whole(firstYear)}</strong> {firstPeriod}
                              {splitAmounts && splitAmounts.Other[0] > 0 && (
                                <em className={styles.tagTemp}>Full</em>
                              )}
                            </span>
                          ) : (
                            <span
                              className={`${styles.inputWrap} ${overLimit(name) ? styles.inputError : ''}`}
                            >
                              <span className={styles.affix}>$</span>
                              <input
                                aria-label={`${name} each year`}
                                aria-invalid={overLimit(name)}
                                aria-describedby={overLimit(name) ? `${name}-limit` : undefined}
                                className={styles.input}
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="500"
                                value={value}
                                onChange={(e) => set(field, readNumber(e.target.value))}
                              />
                              <span className={styles.affix}>a year</span>
                            </span>
                          )}
                          <span className={`${styles.inputWrap} ${styles.splitReturn}`}>
                            <input
                              aria-label={`${name} expected return a year`}
                              className={styles.input}
                              type="number"
                              inputMode="decimal"
                              min="-20"
                              max="40"
                              step="0.5"
                              placeholder={String(Number(returnPct) || 0)}
                              value={own === null || own === undefined ? '' : own}
                              onChange={(e) => {
                                set(returnField, readNumber(e.target.value, -20));
                                set(`${returnField.replace('Pct', '')}Mix`, '');
                              }}
                            />
                            <span className={styles.affix}>%</span>
                          </span>
                        </div>
                        {mixFor(`${name.toLowerCase()}ReturnMix`, own) && (
                          <MixReturnNote mix={mixFor(`${name.toLowerCase()}ReturnMix`, own)} years={yearsShown} />
                        )}
                        {overLimit(name) && (
                          <span className={styles.errorText} id={`${name}-limit`} role="alert">
                            {name === 'RESP'
                              ? `Over the RESP lifetime limit: ${whole(limitFor[name])} left.`
                              : `Over your ${name} room: up to ${whole(limitFor[name])} in the next 12 months.`}
                          </span>
                        )}
                        <span className={styles.hint}>{roomNote(name, firstYear)}</span>
                      </div>
                    );
                  })}
                  {!accountLive.RESP.has && !(Number(respYearly) > 0) && (
                    <button
                      type="button"
                      className={styles.suggest}
                      onClick={() => set('respYearly', Math.round(RESP_GRANT_YEARLY / planRate))}
                    >
                      Saving for a child? Add an RESP
                    </button>
                  )}
                  <div className={`${styles.splitOver} ${overRegistered > 0 ? styles.splitWarn : ''}`}>
                    <span>Over the limits, to a regular account</span>
                    <strong className="tabular-nums">
                      {whole(overRegistered)} {firstPeriod}
                    </strong>
                    {overRegistered > 0 && (
                      <span className={styles.warnText}>
                        More than your TFSA, RRSP, FHSA and RESP can take. You can still save; this part
                        grows in a regular (taxable) account.
                      </span>
                    )}
                  </div>
                  <p className={styles.hint}>
                    {whole(yearlyAdded)} in total over the next 12 months. An empty return uses your
                    plan&rsquo;s {Number(returnPct) || 0}%.
                  </p>
                </div>
              )}
            </div>
          )}

          <div className={styles.field}>
            <span className={styles.label} id="return-label">
              Expected return a year
            </span>
            <div className={styles.segments} role="group" aria-labelledby="return-label">
              {returnChoices.map((choice) => (
                <button
                  key={choice.label}
                  type="button"
                  aria-pressed={!returnMix && Number(returnPct) === choice.value}
                  className={`${styles.segment} ${
                    !returnMix && Number(returnPct) === choice.value ? styles.segmentActive : ''
                  }`}
                  onClick={() => setReturn(choice.value)}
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
                onChange={(e) => setReturn(readNumber(e.target.value, -20))}
              />
              <span className={styles.affix}>%</span>
            </span>
            {savedMixes.length > 0 && (
              <div className={styles.mixChoices}>
                <span className={styles.hint} id="mix-return-label">
                  Or what a saved mix made
                </span>
                <div className={styles.mixChoiceList} role="group" aria-labelledby="mix-return-label">
                  {mixesFirstFor(savedMixes, accountType).map((mix) => (
                    <button
                      key={mix.id}
                      type="button"
                      aria-pressed={returnMix?.id === mix.id}
                      className={`${styles.segment} ${styles.mixChoice} ${
                        returnMix?.id === mix.id ? styles.segmentActive : ''
                      }`}
                      onClick={() => setReturn(mix.returnPct, mix)}
                    >
                      <strong>{mix.returnPct}%</strong>
                      <span>{mix.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
            <span className={styles.hint}>
              Including dividends.
              {live.yearlyReturnPct !== null &&
                ` Your portfolio has made ${live.yearlyReturnPct}% a year so far.`}
            </span>
            {returnMix && <MixReturnNote mix={returnMix} years={yearsShown} />}
            {blendedPct !== null && ownReturns.length > 0 && Math.abs(blendedPct - (Number(returnPct) || 0)) >= 0.05 && (
              <span className={styles.blended} role="status">
                Together, your accounts make about <strong>{blendedPct}% a year</strong>:{' '}
                {ownReturns.join(', ')} {ownReturns.length > 1 ? 'have' : 'has'} {ownReturns.length > 1 ? 'their' : 'its'} own
                return{ownReturns.length > 1 ? 's' : ''}, the rest {Number(returnPct) || 0}%
                {projection.schedule[yearsShown].cumulativeGrants >= 0.5 ? ', RESP grants included' : ''}.
              </span>
            )}
          </div>

          <div className={styles.field}>
            <span className={styles.label} id="years-label">
              Years
              {/* The number picked, also while the slider is dragged */}
              <span className={styles.yearsValue} aria-hidden="true">
                {yearsShown} {yearsShown === 1 ? 'year' : 'years'}
              </span>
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

          <div className={styles.field}>
            <span className={styles.label} id="goal-label">
              Goal <span className={styles.optional}>optional</span>
            </span>
            <div className={styles.segments} role="group" aria-labelledby="goal-label">
              {GOAL_PRESETS.map((choice) => {
                const chosen = Number(goal) === choice.value;
                return (
                  <button
                    key={choice.value}
                    type="button"
                    aria-pressed={chosen}
                    aria-label={`Goal ${choice.label}`}
                    className={`${styles.segment} ${chosen ? styles.segmentActive : ''}`}
                    // Tapping the chosen one again takes the goal away
                    onClick={() => set('goal', chosen ? '' : choice.value)}
                  >
                    <strong>${choice.label}</strong>
                  </button>
                );
              })}
            </div>
            <span className={styles.inputWrap}>
              <span className={styles.affix}>$</span>
              <input
                aria-label="Goal"
                className={styles.input}
                type="number"
                inputMode="decimal"
                min="0"
                step="10000"
                placeholder="Or type any amount"
                value={goal}
                onChange={(e) => set('goal', readNumber(e.target.value))}
              />
            </span>
          </div>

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
                  Yours today is {live.dividendYieldPct.toFixed(2)}%. From your portfolio, so it’s only for now.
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
            </div>
          )}
          {savedPlan && (
            <button type="button" className={styles.clearSaved} onClick={clearSavedPlan}>
              Clear saved plan
            </button>
          )}
        </div>
      </PlanSheet>
    </div>
  );
}
