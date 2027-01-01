import { getAccountCategory, getInvestedAccountIds } from './accountLabel';
import { classifyCashflowTransaction } from './contributions';
import { documentedGain, statementDate, statementRate, statementRateText } from './planAccounts';
import { formatSymbol, getAccountDisplayName } from '@/utils/format';

/**
 * Core UnifiedWealth Portfolio Calculation Engine.
 * Enforces strict CAD/USD separation & conversion, transparent cost-basis reliability,
 * and net-of-cashflow performance metrics.
 */

export function convertCurrency(amount, fromCurrency, toCurrency, usdToCadRate) {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) {
    return null;
  }
  const num = Number(amount);
  const from = (fromCurrency || 'CAD').toUpperCase();
  const to = (toCurrency || 'CAD').toUpperCase();

  if (from === to) return num;
  if (!usdToCadRate || Number(usdToCadRate) <= 0) return null;

  const rate = Number(usdToCadRate);
  if (from === 'USD' && to === 'CAD') return num * rate;
  if (from === 'CAD' && to === 'USD') return num / rate;
  return null;
}

export function normalizeAssetClass(assetType) {
  const raw = (assetType || '').toLowerCase();
  if (raw === 'etf' || raw === 'etfs') return 'ETFs';
  if (raw === 'mutual fund' || raw === 'mutual funds') return 'Mutual funds';
  if (raw === 'bond' || raw === 'bonds' || raw === 'fixed income') return 'Bonds';
  if (raw === 'cash') return 'Cash';
  if (raw === 'real estate' || raw === 'reit') return 'Real Estate';
  if (raw === 'crypto') return 'Crypto';
  if (raw === 'equity' || raw === 'stock' || raw === 'stocks') return 'Stocks';
  return 'Other';
}

export function computeNetDepositsInCurrency(
  transactions = [],
  targetCurrency = 'CAD',
  usdToCadRate = null,
  { startDate = null, endDate = null } = {}
) {
  const target = targetCurrency === 'USD' ? 'USD' : 'CAD';
  let netFlow = 0;
  let flowCount = 0;
  let fxMissingForFlow = false;

  for (const tx of transactions) {
    const type = (tx.transactionType || '').toUpperCase();
    const isDeposit =
      type === 'DEPOSIT' || type === 'CONTRIBUTION' || type === 'TRANSFER_IN';
    const isWithdrawal = type === 'WITHDRAWAL' || type === 'TRANSFER_OUT';
    if (!isDeposit && !isWithdrawal) continue;

    const txDate = (tx.transactionDate || '').slice(0, 10);
    if (startDate && txDate && txDate <= startDate) continue;
    if (endDate && txDate && txDate > endDate) continue;

    const rawAmount = Number(tx.totalAmount || 0);
    if (!Number.isFinite(rawAmount) || rawAmount === 0) continue;

    const signedNative = isWithdrawal ? -Math.abs(rawAmount) : Math.abs(rawAmount);
    const converted = convertCurrency(signedNative, tx.currency || 'CAD', target, usdToCadRate);
    if (converted === null) {
      fxMissingForFlow = true;
      continue;
    }
    netFlow += converted;
    flowCount += 1;
  }

  return {
    netDeposits: fxMissingForFlow ? null : netFlow,
    flowCount,
    fxMissingForFlow,
  };
}

/** Money moved in and out of the portfolio, including cash transfers; own transfers cancel out. */
export function computeNetExternalFlows(transactions = [], currency = 'CAD', usdToCadRate = null) {
  const inflowTypes = new Set([
    'CONTRIBUTION',
    'DEPOSIT',
    'INTERNAL_CASH_TRANSFER_IN',
    'TRANSFER_IN',
    'CASH_TRANSFER_IN',
    'RESP_GRANT',
    'GRANT',
    'CESG',
  ]);
  const outflowTypes = new Set([
    'WITHDRAWAL',
    'INTERNAL_CASH_TRANSFER_OUT',
    'TRANSFER_OUT',
    'CASH_TRANSFER_OUT',
  ]);
  const signedTransferTypes = new Set(['TRANSFER', 'INTERNAL_TRANSFER']);

  let netExternalFlows = 0;
  let flowCount = 0;
  let fxMissingForFlow = false;

  for (const tx of transactions) {
    const type = String(tx?.transactionType || '').trim().toUpperCase();
    const amount = Number(tx?.totalAmount || 0);
    if (!Number.isFinite(amount) || amount === 0) continue;

    let signedAmount = null;
    if (inflowTypes.has(type)) {
      signedAmount = Math.abs(amount);
    } else if (outflowTypes.has(type)) {
      signedAmount = -Math.abs(amount);
    } else if (signedTransferTypes.has(type)) {
      signedAmount = amount;
    }
    if (signedAmount === null) continue;

    const converted = convertCurrency(
      signedAmount,
      tx.currency || 'CAD',
      currency,
      usdToCadRate
    );
    if (converted === null) {
      fxMissingForFlow = true;
      continue;
    }

    netExternalFlows += converted;
    flowCount += 1;
  }

  return { netFlows: netExternalFlows, flowCount, fxMissing: fxMissingForFlow };
}

const dayNumber = (tx) => Date.parse(`${String(tx.transactionDate || '').slice(0, 10)}T00:00:00Z`) / 864e5;
const isWithinDays = (a, b, days) => Math.abs(dayNumber(a) - dayNumber(b)) <= days;

const TRANSFER_MATCH_DAYS = 14;

/** Brokerages report a move to another brokerage as a transfer without an amount. */
const isSentWithoutAmount = (tx) =>
  String(tx.transactionType || '').toUpperCase() === 'TRANSFER' && Number(tx.totalAmount || 0) === 0;

/** A deposit the receiving brokerage describes as a transfer, e.g. "146.16 TRANSFER". */
const isReceivedTransfer = (tx) =>
  ['CONTRIBUTION', 'DEPOSIT', 'TRANSFER_IN'].includes(
    String(tx.transactionType || '').toUpperCase()
  ) &&
  Number(tx.totalAmount || 0) !== 0 &&
  classifyCashflowTransaction(tx) === 'transfer';

const areTwoSides = (a, b) =>
  a.accountId !== b.accountId && isWithinDays(a, b, TRANSFER_MATCH_DAYS);

/**
 * Leaves out transfers between the user's own accounts, which are not new money: those the user
 * marked, and those the receiving brokerage describes as a transfer when the sending account is
 * known too. When both amounts are on record they already cancel out, so both stay.
 */
export function excludeOwnTransfers(transactions = []) {
  const sent = transactions.filter(isSentWithoutAmount);
  return transactions.filter((tx) => {
    const isOwnTransfer =
      tx.isTransferExcluded ||
      (isReceivedTransfer(tx) && sent.some((other) => areTwoSides(other, tx)));
    if (!isOwnTransfer) return true;
    const flow = computeNetExternalFlows([tx], tx.currency || 'CAD').netFlows;
    if (flow === 0) return true;
    return transactions.some(
      (other) =>
        other.accountId !== tx.accountId &&
        isWithinDays(other, tx, 5) &&
        Math.abs(computeNetExternalFlows([other], tx.currency || 'CAD').netFlows + flow) <= 0.05
    );
  });
}

/**
 * Whether money left for another account and the deposit it became is not known. Until then the
 * same money could count as deposited twice.
 */
export function hasUnmarkedTransfer(transactions = []) {
  const received = transactions.filter((tx) => tx.isTransferExcluded || isReceivedTransfer(tx));
  return transactions
    .filter(isSentWithoutAmount)
    .some((tx) => !received.some((other) => areTwoSides(other, tx)));
}

/**
 * For looking at some accounts only: a transfer sent without an amount gets the amount the other
 * account received, so that each side can be counted without the other.
 */
export function fillTransferAmounts(transactions = []) {
  const filled = new Map();
  for (const tx of transactions.filter(isSentWithoutAmount)) {
    const received = transactions.find(
      (other) =>
        !filled.has(other) &&
        (other.isTransferExcluded || isReceivedTransfer(other)) &&
        computeNetExternalFlows([other], other.currency || 'CAD').netFlows > 0 &&
        areTwoSides(other, tx)
    );
    if (!received) continue;
    filled.set(received, { ...received, isTransferExcluded: false });
    filled.set(tx, {
      ...tx,
      transactionType: 'TRANSFER_OUT',
      totalAmount: -Math.abs(Number(received.totalAmount)),
      currency: received.currency,
    });
  }
  return transactions.map((tx) => filled.get(tx) || tx);
}

export function computeEstimatedTotalReturn({
  transactions = [],
  currentValue,
  currency = 'CAD',
  usdToCadRate = null,
} = {}) {
  if (currentValue === null || currentValue === undefined) return null;
  const value = Number(currentValue);
  if (!Number.isFinite(value) || value < 0) return null;

  const {
    netFlows: netExternalFlows,
    flowCount,
    fxMissing,
  } = computeNetExternalFlows(transactions, currency, usdToCadRate);

  if (flowCount === 0 || fxMissing || netExternalFlows <= 0) return null;

  const totalReturnValue = value - netExternalFlows;
  return {
    netExternalFlows,
    totalReturnValue,
    totalReturnPct: (totalReturnValue / netExternalFlows) * 100,
  };
}

// Money put to work (cost of holdings plus cash) normally comes from deposits. When the
// known deposits cover less than this share of it, older deposits are missing.
const MIN_DEPOSIT_COVERAGE = 0.5;
const MIN_ACCOUNT_SHARE = 0.01;

/**
 * Whether the synced deposits are complete enough to base an all-time return on.
 * Brokerages often return only recent activity, which would inflate the return.
 */
export function hasCompleteDepositHistory({ summary, estimate, accounts = [], transactions = [] }) {
  if (!estimate || !summary || hasUnmarkedTransfer(transactions)) return false;
  const { totals, fxRate, displayCurrency } = summary;
  const deployed = Number(totals.investedDisplay || 0) + Number(totals.totalCashDisplay || 0);
  if (estimate.netExternalFlows < deployed * MIN_DEPOSIT_COVERAGE) return false;

  const fundedAccountIds = new Set(
    transactions
      .filter(
        (tx) =>
          computeEstimatedTotalReturn({
            transactions: [tx],
            currentValue: 0,
            currency: displayCurrency,
            usdToCadRate: fxRate.rate,
          }) !== null
      )
      .map((tx) => tx.accountId)
  );
  return accounts.every((account) => {
    const value = convertCurrency(
      account.totalBalance,
      account.currency || 'CAD',
      displayCurrency,
      fxRate.rate
    );
    const isSmall = Number(value || 0) <= Number(totals.totalPortfolioDisplay || 0) * MIN_ACCOUNT_SHARE;
    return isSmall || fundedAccountIds.has(account.id);
  });
}

/**
 * Whether something was sold that was never bought on record: it was owned before the brokerage's
 * records begin, so the deposits that paid for it may be missing too.
 */
function startsWithOlderHoldings(transactions) {
  const held = new Map();
  const sorted = [...transactions].sort((a, b) =>
    String(a.transactionDate || '').localeCompare(String(b.transactionDate || ''))
  );
  // Same-day purchases first, since the order within a day is not known.
  const bought = new Map();
  for (const tx of sorted) {
    const type = String(tx.transactionType || '').toUpperCase();
    if (!tx.ticker || !['BUY', 'REI'].includes(type)) continue;
    const key = `${tx.accountId}|${tx.ticker}|${String(tx.transactionDate || '').slice(0, 10)}`;
    bought.set(key, (bought.get(key) || 0) + Math.abs(Number(tx.quantity || 0)));
  }
  for (const tx of sorted) {
    if (!tx.ticker) continue;
    const position = `${tx.accountId}|${tx.ticker}`;
    const day = `${position}|${String(tx.transactionDate || '').slice(0, 10)}`;
    let quantity = (held.get(position) || 0) + (bought.get(day) || 0);
    bought.delete(day);
    if (String(tx.transactionType || '').toUpperCase() === 'SELL') {
      quantity -= Math.abs(Number(tx.quantity || 0));
      if (quantity < -0.01) return true;
    }
    held.set(position, quantity);
  }
  return false;
}

/**
 * All-time return of the investment accounts together. Cash accounts are left out; money moved
 * from them into an investment account counts as a deposit. `status` says why there is no return.
 */
/**
 * The yearly return that turns the dated deposits and withdrawals into today's value (money
 * weighted, so money added lately counts for the time it was invested). Only from a year of
 * history on, as a shorter period says little about a year. Percent, or null.
 */
export function computeYearlyReturnPct({
  transactions = [],
  currentValue,
  currency = 'CAD',
  usdToCadRate = null,
  now = Date.now(),
} = {}) {
  const value = Number(currentValue);
  if (!Number.isFinite(value) || value <= 0) return null;
  const flows = [];
  for (const tx of transactions) {
    const { netFlows, flowCount, fxMissing } = computeNetExternalFlows([tx], currency, usdToCadRate);
    if (fxMissing) return null;
    const at = Date.parse(`${String(tx.transactionDate || '').slice(0, 10)}T00:00:00Z`);
    if (flowCount && netFlows && Number.isFinite(at)) flows.push({ amount: netFlows, years: (now - at) / 31557600000 });
  }
  if (!flows.length || Math.max(...flows.map((f) => f.years)) < 1) return null;
  // What the deposits would be worth at a yearly rate, less today's value: rises with the rate.
  const gap = (rate) => flows.reduce((sum, f) => sum + f.amount * (1 + rate) ** Math.max(0, f.years), 0) - value;
  let low = -0.95;
  let high = 2;
  if (gap(low) > 0 || gap(high) < 0) return null;
  for (let i = 0; i < 80; i += 1) {
    const mid = (low + high) / 2;
    if (gap(mid) > 0) high = mid;
    else low = mid;
  }
  return ((low + high) / 2) * 100;
}

export function computeInvestmentReturn({
  accounts = [],
  holdings = [],
  transactions = [],
  fxRate = null,
  displayCurrency = 'CAD',
} = {}) {
  const investedIds = getInvestedAccountIds(holdings);
  const cashIds = new Set(
    accounts.filter((a) => getAccountCategory(a, investedIds) === 'Cash').map((a) => a.id)
  );
  // Accounts added by hand (a group plan such as Manulife's) have no deposits on record: what
  // they hold is money put in, not a gain, so they are left out of the return
  const withTransactions = new Set(transactions.map((tx) => tx.accountId));
  const handAddedIds = new Set(
    accounts
      .filter(
        (a) =>
          !withTransactions.has(a.id) &&
          holdings.some((h) => h.accountId === a.id) &&
          holdings.filter((h) => h.accountId === a.id).every((h) => h.source === 'manual')
      )
      .map((a) => a.id)
  );
  const leftOut = [
    ...new Set(accounts.filter((a) => handAddedIds.has(a.id)).map((a) => a.brokerageName)),
  ].filter(Boolean);
  const investmentAccounts = accounts.filter((a) => !cashIds.has(a.id) && !handAddedIds.has(a.id));
  const investmentTransactions = transactions.filter((tx) => !cashIds.has(tx.accountId));
  const summary = buildPortfolioSummary({
    holdings: holdings.filter((h) => !cashIds.has(h.accountId) && !handAddedIds.has(h.accountId)),
    accounts: investmentAccounts,
    fxRate,
    displayCurrency,
  });
  const estimate = computeEstimatedTotalReturn({
    transactions: excludeOwnTransfers(investmentTransactions),
    currentValue: summary.totals.totalPortfolioDisplay,
    currency: displayCurrency,
    usdToCadRate: fxRate?.rate || null,
  });
  if (hasUnmarkedTransfer(investmentTransactions)) {
    return { estimate: null, status: 'unmarked-transfer', leftOut };
  }
  if (!estimate) return { estimate: null, status: 'no-history', leftOut };
  const isComplete = hasCompleteDepositHistory({
    summary,
    estimate,
    accounts: investmentAccounts,
    transactions: investmentTransactions,
  });
  if (!isComplete) return { estimate: null, status: 'missing-deposits', leftOut };
  const dates = investmentTransactions.map((tx) => tx.transactionDate).filter(Boolean).sort();
  return {
    estimate,
    status: 'ok',
    leftOut,
    since: dates[0] ? String(dates[0]).slice(0, 10) : null,
    mayMissOlderDeposits: startsWithOlderHoldings(investmentTransactions),
    yearlyPct: computeYearlyReturnPct({
      transactions: excludeOwnTransfers(investmentTransactions),
      currentValue: summary.totals.totalPortfolioDisplay,
      currency: displayCurrency,
      usdToCadRate: fxRate?.rate || null,
    }),
  };
}

export function computeEstimatedAccountReturns({
  accounts = [],
  holdings = [],
  transactions = [],
  fxRate = null,
  displayCurrency = 'CAD',
} = {}) {
  const holdingsByAccount = new Map();
  for (const holding of holdings) {
    const accountHoldings = holdingsByAccount.get(holding.accountId) || [];
    accountHoldings.push(holding);
    holdingsByAccount.set(holding.accountId, accountHoldings);
  }

  const transactionsByAccount = new Map();
  for (const transaction of transactions) {
    const accountTransactions = transactionsByAccount.get(transaction.accountId) || [];
    accountTransactions.push(transaction);
    transactionsByAccount.set(transaction.accountId, accountTransactions);
  }

  return accounts.map((account) => {
    const accountSummary = buildPortfolioSummary({
      holdings: holdingsByAccount.get(account.id) || [],
      accounts: [account],
      fxRate,
      displayCurrency,
    });
    const accountTransactions = transactionsByAccount.get(account.id) || [];
    const returnEstimate = computeEstimatedTotalReturn({
      transactions: accountTransactions,
      currentValue: accountSummary.totals.totalPortfolioDisplay,
      currency: displayCurrency,
      usdToCadRate: fxRate?.rate || null,
    });
    // An account added by hand (a group plan) has no transactions: its statements give the gain
    const own = holdingsByAccount.get(account.id) || [];
    if (
      accountTransactions.length === 0 &&
      own.length > 0 &&
      own.every((h) => h.source === 'manual')
    ) {
      // The statement's own rate since the first contribution, as it gives it
      const rate = statementRate(own);
      if (rate) {
        return {
          ...account,
          returnPct: rate.pct,
          // Short on the card ("+24.4% a year · Sep 30 statement"), in full when pointed at
          returnText: `${rate.pct >= 0 ? '+' : '−'}${Math.abs(rate.pct).toFixed(1)}%${
            rate.yearly ? ' a year' : ''
          } · ${statementDate(rate.asOf).replace(/, \d{4}$/, '')} statement`,
          returnTitle: `${statementRateText(rate)}, from the statement of ${statementDate(rate.asOf)}`,
        };
      }
      const shown = documentedGain(own);
      if (shown?.estimate != null && shown.putIn > 0) {
        return {
          ...account,
          returnPct: (shown.estimate / shown.putIn) * 100,
          returnApproximate: shown.approximate,
        };
      }
    }
    return {
      ...account,
      returnPct: hasCompleteDepositHistory({
        summary: accountSummary,
        estimate: returnEstimate,
        accounts: [account],
        transactions: accountTransactions,
      })
        ? returnEstimate.totalReturnPct
        : null,
    };
  });
}

export function computePerformanceMetrics({
  snapshots = [],
  transactions = [],
  currency = 'CAD',
  usdToCadRate = null,
} = {}) {
  if (!Array.isArray(snapshots) || snapshots.length < 2) {
    return {
      hasSufficientData: false,
      startDate: null,
      endDate: null,
      startValue: null,
      endValue: null,
      portfolioGrowthValue: null,
      portfolioGrowthPct: null,
      netDeposits: null,
      investmentReturnValue: null,
      investmentReturnPct: null,
    };
  }

  const target = currency === 'USD' ? 'USD' : 'CAD';
  const sorted = [...snapshots].sort((a, b) =>
    String(a.snapshotDate).localeCompare(String(b.snapshotDate))
  );
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  const startValue = Number(target === 'USD' ? first.totalValueUsd : first.totalValueCad);
  const endValue = Number(target === 'USD' ? last.totalValueUsd : last.totalValueCad);

  if (!Number.isFinite(startValue) || !Number.isFinite(endValue) || startValue <= 0) {
    return {
      hasSufficientData: false,
      startDate: first.snapshotDate,
      endDate: last.snapshotDate,
      startValue: null,
      endValue: null,
      portfolioGrowthValue: null,
      portfolioGrowthPct: null,
      netDeposits: null,
      investmentReturnValue: null,
      investmentReturnPct: null,
    };
  }

  const portfolioGrowthValue = endValue - startValue;
  const portfolioGrowthPct = (portfolioGrowthValue / startValue) * 100;

  // Adjust for external cash flows (deposits / withdrawals) when available
  let netDeposits = null;
  const flowSummary = computeNetDepositsInCurrency(transactions, target, usdToCadRate, {
    startDate: first.snapshotDate,
    endDate: last.snapshotDate,
  });

  if (flowSummary.flowCount > 0 && flowSummary.netDeposits !== null) {
    netDeposits = flowSummary.netDeposits;
  } else if (
    first.totalInvestedCad !== null &&
    first.totalInvestedCad !== undefined &&
    last.totalInvestedCad !== null &&
    last.totalInvestedCad !== undefined
  ) {
    const startInv =
      target === 'USD' && first.fxRateUsed
        ? Number(first.totalInvestedCad) / Number(first.fxRateUsed)
        : Number(first.totalInvestedCad);
    const endInv =
      target === 'USD' && last.fxRateUsed
        ? Number(last.totalInvestedCad) / Number(last.fxRateUsed)
        : Number(last.totalInvestedCad);
    if (Number.isFinite(startInv) && Number.isFinite(endInv)) {
      netDeposits = endInv - startInv;
    }
  }

  let investmentReturnValue = null;
  let investmentReturnPct = null;
  if (netDeposits !== null && Number.isFinite(netDeposits)) {
    investmentReturnValue = portfolioGrowthValue - netDeposits;
    const avgCapital = startValue + netDeposits * 0.5;
    if (avgCapital > 0) {
      investmentReturnPct = (investmentReturnValue / avgCapital) * 100;
    }
  }

  return {
    hasSufficientData: true,
    startDate: first.snapshotDate,
    endDate: last.snapshotDate,
    startValue,
    endValue,
    portfolioGrowthValue,
    portfolioGrowthPct,
    netDeposits,
    investmentReturnValue,
    investmentReturnPct,
  };
}

export function buildPortfolioSummary({
  holdings = [],
  accounts = [],
  snapshots = [],
  fxRate = { rate: 1.432, source: 'Bank of Canada', recordedAt: null },
  displayCurrency = 'CAD',
}) {
  const usdToCad = Number(fxRate?.rate) > 0 ? Number(fxRate.rate) : null;
  const target = displayCurrency === 'USD' ? 'USD' : 'CAD';

  let holdingsCadNative = 0;
  let holdingsUsdNative = 0;
  let holdingsValueCad = 0;
  let holdingsValueUsd = 0;
  let cashCadNative = 0;
  let cashUsdNative = 0;

  let hasCadAssets = false;
  let hasUsdAssets = false;
  let fxMissingForConversion = false;

  let reliableCostBasisCount = 0;
  let investedDisplayTotal = 0;
  let unrealizedGainDisplayTotal = 0;
  let reliableMarketValueForGain = 0;

  const assetBuckets = new Map();
  const brokerageBuckets = new Map();
  const currencyBuckets = new Map();

  // Each slice keeps what it is made of (holdings, added up by symbol, and cash by account), so
  // a chart can list them when a slice is opened.
  const addBucket = (map, key, val, part = null) => {
    if (val === null || Number.isNaN(val) || val <= 0) return;
    const bucket = map.get(key) || { value: 0, parts: new Map() };
    bucket.value += val;
    if (part) {
      const prev = bucket.parts.get(part.key);
      bucket.parts.set(part.key, prev ? { ...prev, value: prev.value + val } : { ...part, value: val });
    }
    map.set(key, bucket);
  };

  for (const acct of accounts) {
    const cash = Number(acct.cashBalance || 0);
    const curr = (acct.currency || 'CAD').toUpperCase();
    if (cash > 0) {
      if (curr === 'USD') hasUsdAssets = true;
      else hasCadAssets = true;
    }
    if (curr === 'USD') cashUsdNative += cash;
    else cashCadNative += cash;

    const cashDisplay = convertCurrency(cash, curr, target, usdToCad);
    if (cash > 0 && cashDisplay === null) {
      fxMissingForConversion = true;
    }
    if (cashDisplay !== null && cashDisplay > 0) {
      const cashPart = {
        key: `cash:${acct.id || `${acct.brokerageName}|${acct.accountName}`}`,
        kind: 'cash',
        label: `Cash · ${getAccountDisplayName(acct)}`,
        sub: acct.brokerageName || 'Manual',
      };
      addBucket(assetBuckets, 'Cash', cashDisplay, cashPart);
      addBucket(brokerageBuckets, acct.brokerageName || 'Manual', cashDisplay, cashPart);
      addBucket(currencyBuckets, curr, cashDisplay, cashPart);
    }
  }

  const enrichedHoldings = holdings.map((h) => {
    const curr = (h.currency || 'CAD').toUpperCase();
    const qty = Number(h.quantity || 0);
    const currentPrice =
      h.currentPrice !== null && h.currentPrice !== undefined ? Number(h.currentPrice) : null;
    const rawMarketValue =
      h.marketValue !== null && h.marketValue !== undefined
        ? Number(h.marketValue)
        : currentPrice !== null
          ? qty * currentPrice
          : 0;

    if (rawMarketValue > 0) {
      if (curr === 'USD') hasUsdAssets = true;
      else hasCadAssets = true;
    }

    if (curr === 'USD') holdingsUsdNative += rawMarketValue;
    else holdingsCadNative += rawMarketValue;

    const valueCad = convertCurrency(rawMarketValue, curr, 'CAD', usdToCad);
    const valueUsd = convertCurrency(rawMarketValue, curr, 'USD', usdToCad);
    const valueDisplay = target === 'USD' ? valueUsd : valueCad;

    if (rawMarketValue > 0 && valueDisplay === null) {
      fxMissingForConversion = true;
    }

    if (valueCad !== null) holdingsValueCad += valueCad;
    if (valueUsd !== null) holdingsValueUsd += valueUsd;

    const hasAvgCost =
      h.averageCost !== null &&
      h.averageCost !== undefined &&
      !Number.isNaN(Number(h.averageCost)) &&
      Number(h.averageCost) >= 0;

    const costBasisReliable = h.costBasisReliable !== false && hasAvgCost;
    let costTotalNative = null;
    let unrealizedGainNative = null;
    let unrealizedGainPct = null;

    if (costBasisReliable) {
      reliableCostBasisCount += 1;
      costTotalNative = qty * Number(h.averageCost);
      unrealizedGainNative = rawMarketValue - costTotalNative;
      unrealizedGainPct =
        costTotalNative > 0 ? (unrealizedGainNative / costTotalNative) * 100 : null;

      const costDisplay = convertCurrency(costTotalNative, curr, target, usdToCad);
      const gainDisplay = convertCurrency(unrealizedGainNative, curr, target, usdToCad);
      if (costDisplay !== null) investedDisplayTotal += costDisplay;
      if (gainDisplay !== null) unrealizedGainDisplayTotal += gainDisplay;
      if (valueDisplay !== null) reliableMarketValueForGain += valueDisplay;
    }

    const assetCategory = normalizeAssetClass(h.assetType);
    const brokerageName = h.brokerageName || 'Manual';

    if (valueDisplay !== null) {
      const symbol = h.ticker ? formatSymbol(h.ticker) : h.securityName || h.name || 'Holding';
      const holdingPart = {
        key: `h:${symbol}`,
        kind: 'holding',
        label: symbol,
        ticker: h.ticker || null,
        sub: h.securityName || h.name || null,
        assetType: h.assetType || null,
      };
      addBucket(assetBuckets, assetCategory, valueDisplay, holdingPart);
      addBucket(brokerageBuckets, brokerageName, valueDisplay, holdingPart);
      addBucket(currencyBuckets, curr, valueDisplay, holdingPart);
    }

    return {
      ...h,
      currency: curr,
      quantity: qty,
      currentPrice,
      marketValueNative: rawMarketValue,
      marketValueCad: valueCad,
      marketValueUsd: valueUsd,
      marketValueDisplay: valueDisplay,
      costBasisReliable,
      costTotalNative,
      unrealizedGainNative,
      unrealizedGainDisplay:
        unrealizedGainNative !== null
          ? convertCurrency(unrealizedGainNative, curr, target, usdToCad)
          : null,
      unrealizedGainPct,
    };
  });

  const canComputeCad = !hasUsdAssets || usdToCad !== null;
  const canComputeUsd = !hasCadAssets || usdToCad !== null;

  const cashTotalCad = canComputeCad
    ? cashCadNative + (convertCurrency(cashUsdNative, 'USD', 'CAD', usdToCad) ?? 0)
    : null;
  const cashTotalUsd = canComputeUsd
    ? cashUsdNative + (convertCurrency(cashCadNative, 'CAD', 'USD', usdToCad) ?? 0)
    : null;

  const totalPortfolioCad = canComputeCad ? holdingsValueCad + cashTotalCad : null;
  const totalPortfolioUsd = canComputeUsd ? holdingsValueUsd + cashTotalUsd : null;

  const totalPortfolioDisplay = target === 'USD' ? totalPortfolioUsd : totalPortfolioCad;
  const totalCashDisplay = target === 'USD' ? cashTotalUsd : cashTotalCad;

  const toAllocationArray = (map) =>
    Array.from(map.entries())
      .map(([label, { value, parts }]) => ({
        label,
        value,
        parts: Array.from(parts.values()).sort((a, b) => b.value - a.value),
      }))
      .sort((a, b) => b.value - a.value);

  const holdingsWithWeight = enrichedHoldings
    .map((h) => ({
      ...h,
      weightPct:
        totalPortfolioDisplay && totalPortfolioDisplay > 0 && h.marketValueDisplay !== null
          ? (h.marketValueDisplay / totalPortfolioDisplay) * 100
          : 0,
    }))
    .sort((a, b) => (b.marketValueDisplay ?? -1) - (a.marketValueDisplay ?? -1));

  const snapshotChangePct = computePeriodDelta(snapshots, target);

  return {
    displayCurrency: target,
    fxRate: {
      rate: usdToCad,
      source: fxRate?.source || 'Unavailable',
      recordedAt: fxRate?.recordedAt || null,
      stale: Boolean(fxRate?.stale),
      unavailable: Boolean(fxRate?.unavailable || fxMissingForConversion),
    },
    totals: {
      totalPortfolioCad,
      totalPortfolioUsd,
      totalPortfolioDisplay,
      totalCashCad: cashTotalCad,
      totalCashUsd: cashTotalUsd,
      totalCashDisplay,
      cashCadNative,
      cashUsdNative,
      holdingsCadNative,
      holdingsUsdNative,
      investedDisplay:
        reliableCostBasisCount > 0 && !fxMissingForConversion ? investedDisplayTotal : null,
      unrealizedGainDisplay:
        reliableCostBasisCount > 0 && !fxMissingForConversion ? unrealizedGainDisplayTotal : null,
      unrealizedGainPct:
        reliableCostBasisCount > 0 && investedDisplayTotal > 0 && !fxMissingForConversion
          ? (unrealizedGainDisplayTotal / investedDisplayTotal) * 100
          : null,
      reliableMarketValueForGain,
      reliableCostBasisCount,
      totalHoldingsCount: holdings.length,
      hasIncompleteCostBasis: reliableCostBasisCount < holdings.length,
      snapshotChangePct,
      fxMissingForConversion,
    },
    allocations: {
      byAssetClass: toAllocationArray(assetBuckets),
      byBrokerage: toAllocationArray(brokerageBuckets),
      byCurrency: toAllocationArray(currencyBuckets),
    },
    holdings: holdingsWithWeight,
    topHoldings: combineSameInvestment(holdingsWithWeight).slice(0, 5),
  };
}

/** One row per investment, however many accounts hold it. */
export function combineSameInvestment(holdings) {
  const rows = new Map();
  for (const holding of holdings) {
    const key = `${formatSymbol(holding.ticker)}|${holding.currency}`;
    const row = rows.get(key);
    if (!row) {
      rows.set(key, { ...holding, accountIds: new Set([holding.accountId]) });
      continue;
    }
    row.accountIds.add(holding.accountId);
    row.weightPct += holding.weightPct;
    if (holding.marketValueDisplay !== null) {
      row.marketValueDisplay = (row.marketValueDisplay ?? 0) + holding.marketValueDisplay;
    }
  }
  return [...rows.values()]
    .map(({ accountIds, ...row }) => ({ ...row, accountCount: accountIds.size }))
    .sort((a, b) => (b.marketValueDisplay ?? -1) - (a.marketValueDisplay ?? -1));
}

function computePeriodDelta(snapshots, currency) {
  if (!Array.isArray(snapshots) || snapshots.length < 2) return null;
  const latest = snapshots[snapshots.length - 1];
  const prev = snapshots[snapshots.length - 2];
  const currVal = Number(currency === 'USD' ? latest.totalValueUsd : latest.totalValueCad);
  const prevVal = Number(currency === 'USD' ? prev.totalValueUsd : prev.totalValueCad);
  if (!prevVal || prevVal <= 0) return null;
  return ((currVal - prevVal) / prevVal) * 100;
}
