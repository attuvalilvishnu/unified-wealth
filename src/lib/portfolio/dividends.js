import { convertCurrency } from './calculator';
import { formatSymbol } from '@/utils/format';

const DIVIDEND_TYPES = new Set([
  'DIVIDEND',
  'SUBSTITUTE_DIVIDEND',
  'STOCK_DIVIDEND',
  'DISTRIBUTION',
  'CAPITAL_GAINS_LONG',
  'CAPITAL_GAINS_SHORT',
]);

export function isDividendTransaction(tx) {
  if (!tx) return false;
  const type = String(tx.transactionType || '').trim().toUpperCase();
  if (DIVIDEND_TYPES.has(type)) return true;
  if (type.includes('DIVIDEND') || type.includes('DISTRIBUTION')) return true;
  return false;
}

function monthDiff(ymA, ymB) {
  const [yA, mA] = ymA.split('-').map(Number);
  const [yB, mB] = ymB.split('-').map(Number);
  return (yB - yA) * 12 + (mB - mA);
}

function inferCadenceAndAnnualEstimate(monthEntries, marketValueDisplay) {
  // monthEntries is sorted ascending: Array<[YYYY-MM, amountInDisplayCurrency]>
  if (!monthEntries || monthEntries.length === 0) {
    return { cadence: 'None', multiplier: 0, annualEstimate: 0 };
  }

  const trailingSum = monthEntries.reduce((acc, [, v]) => acc + v, 0);
  const latestMonthAmt = monthEntries[monthEntries.length - 1][1];

  if (monthEntries.length >= 5) {
    // Avg of recent monthly payouts * 12
    const recent = monthEntries.slice(-6);
    const avgMonthly = recent.reduce((acc, [, v]) => acc + v, 0) / recent.length;
    return {
      cadence: 'Monthly',
      multiplier: 12,
      annualEstimate: avgMonthly * 12,
    };
  }

  if (monthEntries.length >= 2) {
    const gaps = [];
    for (let i = 1; i < monthEntries.length; i += 1) {
      gaps.push(monthDiff(monthEntries[i - 1][0], monthEntries[i][0]));
    }
    const avgGap = gaps.reduce((a, b) => a + b, 0) / gaps.length;

    if (avgGap <= 1.6) {
      const avgMonthly = trailingSum / monthEntries.length;
      return {
        cadence: 'Monthly',
        multiplier: 12,
        annualEstimate: avgMonthly * 12,
      };
    }
    if (avgGap <= 4.5) {
      const recentQuarterAvg =
        monthEntries.slice(-4).reduce((acc, [, v]) => acc + v, 0) /
        Math.min(monthEntries.length, 4);
      return {
        cadence: 'Quarterly',
        multiplier: 4,
        annualEstimate: recentQuarterAvg * 4,
      };
    }
    if (avgGap <= 8) {
      const avgSemi = trailingSum / monthEntries.length;
      return {
        cadence: 'Semi-Annual',
        multiplier: 2,
        annualEstimate: avgSemi * 2,
      };
    }
    return {
      cadence: 'Annual',
      multiplier: 1,
      annualEstimate: latestMonthAmt,
    };
  }

  // Single payout month observed so far (e.g. recently purchased quarterly ETF like SCHD/VOO)
  if (marketValueDisplay > 0) {
    const impliedQuarterlyYield = ((latestMonthAmt * 4) / marketValueDisplay) * 100;
    const impliedMonthlyYield = ((latestMonthAmt * 12) / marketValueDisplay) * 100;
    if (impliedQuarterlyYield <= 14) {
      return {
        cadence: 'Quarterly (est.)',
        multiplier: 4,
        annualEstimate: latestMonthAmt * 4,
      };
    }
    if (impliedMonthlyYield <= 35) {
      return {
        cadence: 'Monthly (est.)',
        multiplier: 12,
        annualEstimate: latestMonthAmt * 12,
      };
    }
  }

  return {
    cadence: 'Annual / Irregular',
    multiplier: 1,
    annualEstimate: trailingSum,
  };
}

/**
 * Computes lifetime dividends, monthly & yearly dividend breakdowns,
 * and next-year expected dividend income from active holdings + payout history.
 */
export function buildDividendAnalytics({
  transactions = [],
  holdings = [],
  fxRate = null,
  displayCurrency = 'CAD',
  referenceDate = null,
} = {}) {
  const target = displayCurrency === 'USD' ? 'USD' : 'CAD';
  const usdToCad = fxRate?.rate && fxRate.rate > 0 ? Number(fxRate.rate) : null;

  // Today's date where the user is (not UTC, which is a day ahead on a Canadian evening), kept
  // as midnight UTC so the UTC getters below read that local date.
  const local = new Date();
  const now = referenceDate
    ? new Date(`${referenceDate}T00:00:00Z`)
    : new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate()));
  const currentYear = now.getUTCFullYear();
  // The year the 12-month estimate is named for ("2027 expected"): the year we are in, and the
  // coming one once December starts, when little of this year is left to forecast.
  const nextYear = now.getUTCMonth() === 11 ? currentYear + 1 : currentYear;

  const cutoff12mDate = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), now.getUTCDate()));
  const cutoff12mStr = cutoff12mDate.toISOString().slice(0, 10);

  let totalEarned = 0;
  let totalEarnedYtd = 0;
  let trailing12mEarned = 0;
  let fxMissing = false;

  const payouts = [];
  const byYearMap = new Map();
  const byYearMonthMap = new Map(); // 'YYYY-MM' -> amount
  const bySymbolLifetimeMap = new Map(); // sym -> { symbol, total, count, lastDate }
  const bySymbolTrailingMonths = new Map(); // sym -> Map<'YYYY-MM', amount>
  const byAccountMap = new Map(); // accountId (or brokerage|accountName) -> { label, brokerageName, total, count }

  for (const tx of transactions) {
    if (!isDividendTransaction(tx)) continue;
    const rawAmt = Number(tx.totalAmount || 0);
    if (!Number.isFinite(rawAmt) || rawAmt <= 0) continue;

    const converted = convertCurrency(rawAmt, tx.currency || 'CAD', target, usdToCad);
    if (converted === null) {
      fxMissing = true;
      continue;
    }

    const dateStr = String(tx.transactionDate || '').slice(0, 10);
    if (!dateStr || dateStr.length < 7) continue;
    const year = Number(dateStr.slice(0, 4));
    const ym = dateStr.slice(0, 7);
    const symbol = tx.ticker ? formatSymbol(tx.ticker) : 'CASH';

    totalEarned += converted;
    if (year === currentYear) {
      totalEarnedYtd += converted;
    }
    if (dateStr >= cutoff12mStr) {
      trailing12mEarned += converted;
      if (!bySymbolTrailingMonths.has(symbol)) {
        bySymbolTrailingMonths.set(symbol, new Map());
      }
      const symMonths = bySymbolTrailingMonths.get(symbol);
      symMonths.set(ym, (symMonths.get(ym) || 0) + converted);
    }

    const prevYear = byYearMap.get(year) || { year, total: 0, count: 0, monthsActive: new Set() };
    prevYear.total += converted;
    prevYear.count += 1;
    prevYear.monthsActive.add(ym);
    byYearMap.set(year, prevYear);

    byYearMonthMap.set(ym, (byYearMonthMap.get(ym) || 0) + converted);

    const prevSym = bySymbolLifetimeMap.get(symbol) || {
      symbol,
      rawTicker: tx.ticker,
      total: 0,
      count: 0,
      lastDate: dateStr,
    };
    prevSym.total += converted;
    prevSym.count += 1;
    if (dateStr > prevSym.lastDate) prevSym.lastDate = dateStr;
    bySymbolLifetimeMap.set(symbol, prevSym);

    const acctKey =
      tx.accountId || `${tx.brokerageName || 'Brokerage'}|${tx.accountName || 'Account'}`;
    const prevAcct = byAccountMap.get(acctKey) || {
      accountName: tx.accountName || 'Account',
      brokerageName: tx.brokerageName || 'Brokerage',
      total: 0,
      count: 0,
    };
    prevAcct.total += converted;
    prevAcct.count += 1;
    byAccountMap.set(acctKey, prevAcct);

    payouts.push({
      id: tx.id,
      date: dateStr,
      symbol,
      rawTicker: tx.ticker,
      accountKey: acctKey,
      brokerageName: tx.brokerageName || 'Brokerage',
      accountName: tx.accountName || 'Account',
      nativeAmount: rawAmt,
      nativeCurrency: tx.currency || 'CAD',
      displayAmount: converted,
    });
  }

  payouts.sort((a, b) => b.date.localeCompare(a.date));

  const yearlyBreakdown = Array.from(byYearMap.values())
    .map((y) => ({
      year: y.year,
      total: Number(y.total.toFixed(2)),
      count: y.count,
      monthlyAverage: Number((y.total / Math.max(1, y.monthsActive.size)).toFixed(2)),
      monthsWithPayouts: y.monthsActive.size,
    }))
    .sort((a, b) => b.year - a.year);

  // Build full 12-month series for each available year + a trailing-12-month series
  const availableYears = yearlyBreakdown.map((y) => y.year);
  if (!availableYears.includes(currentYear)) {
    availableYears.unshift(currentYear);
  }

  const monthlyByYear = {};
  const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  for (const yr of availableYears) {
    monthlyByYear[yr] = MONTH_LABELS.map((label, idx) => {
      const mm = String(idx + 1).padStart(2, '0');
      const ym = `${yr}-${mm}`;
      return {
        key: ym,
        label,
        year: yr,
        month: idx + 1,
        amount: Number((byYearMonthMap.get(ym) || 0).toFixed(2)),
      };
    });
  }

  const trailing12Months = [];
  for (let offset = 11; offset >= 0; offset -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - offset, 1));
    const yr = d.getUTCFullYear();
    const mIdx = d.getUTCMonth();
    const ym = `${yr}-${String(mIdx + 1).padStart(2, '0')}`;
    trailing12Months.push({
      key: ym,
      label: `${MONTH_LABELS[mIdx]} '${String(yr).slice(2)}`,
      year: yr,
      month: mIdx + 1,
      amount: Number((byYearMonthMap.get(ym) || 0).toFixed(2)),
    });
  }

  // Group current active holdings by normalized symbol to project next year's dividends
  const activeHoldingsBySymbol = new Map();
  let totalHoldingsValueDisplay = 0;

  for (const h of holdings) {
    const qty = Number(h.quantity || 0);
    if (qty <= 0) continue;
    const rawMv =
      h.marketValue !== null && h.marketValue !== undefined
        ? Number(h.marketValue)
        : h.currentPrice !== null && h.currentPrice !== undefined
          ? qty * Number(h.currentPrice)
          : 0;
    if (!Number.isFinite(rawMv) || rawMv <= 0) continue;

    const mvDisplay = convertCurrency(rawMv, h.currency || 'CAD', target, usdToCad);
    if (mvDisplay === null) continue;

    totalHoldingsValueDisplay += mvDisplay;
    const sym = formatSymbol(h.ticker);
    const prev = activeHoldingsBySymbol.get(sym) || {
      symbol: sym,
      rawTicker: h.ticker,
      assetType: h.assetType,
      securityName: h.securityName || h.name || null,
      quantity: 0,
      marketValueDisplay: 0,
      accounts: new Map(),
    };
    prev.quantity += qty;
    prev.marketValueDisplay += mvDisplay;
    // The shares in each account, so an expected payout can be shown account by account
    const acctKey = h.accountId || `${h.brokerageName || 'Brokerage'}|${h.accountName || 'Account'}`;
    const acct = prev.accounts.get(acctKey) || {
      key: acctKey,
      accountName: h.accountName || 'Account',
      brokerageName: h.brokerageName || 'Brokerage',
      quantity: 0,
    };
    acct.quantity += qty;
    prev.accounts.set(acctKey, acct);
    activeHoldingsBySymbol.set(sym, prev);
  }

  const projectedBySymbol = [];
  let expectedNextYearTotal = 0;

  for (const [sym, pos] of activeHoldingsBySymbol.entries()) {
    const monthMap = bySymbolTrailingMonths.get(sym);
    if (!monthMap || monthMap.size === 0) continue;

    const sortedMonths = Array.from(monthMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const { cadence, annualEstimate } = inferCadenceAndAnnualEstimate(
      sortedMonths,
      pos.marketValueDisplay
    );

    // Sanity cap: if user partially sold a position after receiving large dividends earlier in the year,
    // cap implied yield at 45% of current position value so sold shares don't inflate next year's projection.
    const maxReasonable = pos.marketValueDisplay * 0.45;
    const boundedAnnual = Math.min(annualEstimate, maxReasonable);
    if (boundedAnnual <= 0) continue;

    const impliedYieldPct =
      pos.marketValueDisplay > 0 ? (boundedAnnual / pos.marketValueDisplay) * 100 : 0;

    expectedNextYearTotal += boundedAnnual;
    projectedBySymbol.push({
      symbol: sym,
      rawTicker: pos.rawTicker,
      assetType: pos.assetType,
      securityName: pos.securityName,
      cadence,
      marketValueDisplay: Number(pos.marketValueDisplay.toFixed(2)),
      quantity: pos.quantity,
      accounts: Array.from(pos.accounts.values()),
      expectedAnnual: Number(boundedAnnual.toFixed(2)),
      expectedMonthlyAvg: Number((boundedAnnual / 12).toFixed(2)),
      impliedYieldPct: Number(impliedYieldPct.toFixed(2)),
      historicalEarned: Number((bySymbolLifetimeMap.get(sym)?.total || 0).toFixed(2)),
    });
  }

  projectedBySymbol.sort((a, b) => b.expectedAnnual - a.expectedAnnual);

  // Holding by holding: what it paid in the last 12 months against what it is expected to pay
  // next year, so a change in the yield can be explained. Biggest difference first.
  const expectedBySymbol = new Map(projectedBySymbol.map((p) => [p.symbol, p]));
  const yieldChanges = [];
  for (const sym of new Set([...bySymbolTrailingMonths.keys(), ...expectedBySymbol.keys()])) {
    const received = Array.from(bySymbolTrailingMonths.get(sym)?.values() || []).reduce(
      (sum, amount) => sum + amount,
      0
    );
    const expected = expectedBySymbol.get(sym)?.expectedAnnual || 0;
    const change = expected - received;
    if (Math.abs(change) < 0.5) continue;
    const held = activeHoldingsBySymbol.get(sym);
    const reason = !held
      ? 'sold'
      : received <= 0
        ? 'new'
        : change < 0
          ? 'less'
          : 'more';
    yieldChanges.push({
      symbol: sym,
      rawTicker: held?.rawTicker || bySymbolLifetimeMap.get(sym)?.rawTicker || sym,
      assetType: held?.assetType || null,
      securityName: held?.securityName || null,
      received: Number(received.toFixed(2)),
      expected: Number(expected.toFixed(2)),
      change: Number(change.toFixed(2)),
      reason,
    });
  }
  yieldChanges.sort((a, b) => Math.abs(b.change) - Math.abs(a.change));

  const topLifetimeSymbols = Array.from(bySymbolLifetimeMap.values())
    .map((s) => ({
      ...s,
      assetType: activeHoldingsBySymbol.get(s.symbol)?.assetType || null,
      total: Number(s.total.toFixed(2)),
      currentlyHeld: activeHoldingsBySymbol.has(s.symbol),
    }))
    .sort((a, b) => b.total - a.total);

  const payoutsWithAssetType = payouts.map((p) => ({
    ...p,
    assetType: activeHoldingsBySymbol.get(p.symbol)?.assetType || null,
  }));

  const byAccount = Array.from(byAccountMap.values())
    .map((a) => ({ ...a, total: Number(a.total.toFixed(2)) }))
    .sort((a, b) => b.total - a.total);

  const portfolioForwardYieldPct =
    totalHoldingsValueDisplay > 0
      ? Number(((expectedNextYearTotal / totalHoldingsValueDisplay) * 100).toFixed(2))
      : 0;
  // What was actually paid in the last 12 months, on the same value today, so it can be set
  // beside the expected yield.
  const trailing12mYieldPct =
    totalHoldingsValueDisplay > 0
      ? Number(((trailing12mEarned / totalHoldingsValueDisplay) * 100).toFixed(2))
      : 0;

  // Upcoming / Expected dividends for current & next calendar month
  const latestPayoutDateBySymbol = new Map();
  const payoutsByMonthAndSymbol = new Map();
  for (const p of payoutsWithAssetType) {
    if (!p.symbol) continue;
    if (!latestPayoutDateBySymbol.has(p.symbol) && p.date) {
      latestPayoutDateBySymbol.set(p.symbol, p.date);
    }
    const ym = String(p.date || '').slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;
    if (!payoutsByMonthAndSymbol.has(ym)) {
      payoutsByMonthAndSymbol.set(ym, new Map());
    }
    const symMap = payoutsByMonthAndSymbol.get(ym);
    const prev = symMap.get(p.symbol) || { amount: 0, latestDate: p.date, byAccount: new Map() };
    prev.amount += Number(p.displayAmount || 0);
    const acct = prev.byAccount.get(p.accountKey) || {
      key: p.accountKey,
      accountName: p.accountName,
      brokerageName: p.brokerageName,
      amount: 0,
    };
    acct.amount += Number(p.displayAmount || 0);
    prev.byAccount.set(p.accountKey, acct);
    if (p.date > prev.latestDate) prev.latestDate = p.date;
    symMap.set(p.symbol, prev);
  }

  const todayStr = now.toISOString().slice(0, 10);

  const buildUpcomingForMonth = (yr, mNum) => {
    const ym = `${yr}-${String(mNum).padStart(2, '0')}`;
    const daysInMonth = new Date(Date.UTC(yr, mNum, 0)).getUTCDate();
    const monthDate = new Date(Date.UTC(yr, mNum - 1, 1));
    const monthLabel = `${monthDate.toLocaleString('en-US', { month: 'long', timeZone: 'UTC' })} ${yr}`;
    const shortMonth = `${MONTH_LABELS[mNum - 1]} ${yr}`;
    const symMap = payoutsByMonthAndSymbol.get(ym) || new Map();

    const items = [];
    let totalExpected = 0;
    let totalReceived = 0;

    for (const proj of projectedBySymbol) {
      const sym = proj.symbol;
      const receivedInfo = symMap.get(sym) || null;
      const lastDate = latestPayoutDateBySymbol.get(sym) || null;
      const lastMonth = lastDate ? Number(lastDate.slice(5, 7)) : null;
      const lastDay = lastDate ? Number(lastDate.slice(8, 10)) : 28;

      let paysInMonth = false;
      let divisor = 12;
      const cad = String(proj.cadence || '');
      if (cad.startsWith('Monthly')) {
        paysInMonth = true;
        divisor = 12;
      } else if (cad.startsWith('Quarterly')) {
        divisor = 4;
        paysInMonth = lastMonth != null && lastMonth % 3 === mNum % 3;
      } else if (cad.startsWith('Semi-Annual')) {
        divisor = 2;
        paysInMonth = lastMonth != null && lastMonth % 6 === mNum % 6;
      } else if (cad.startsWith('Annual')) {
        divisor = 1;
        paysInMonth = lastMonth != null && lastMonth === mNum;
      }

      if (!paysInMonth && !receivedInfo) continue;

      const estAmt = Number((proj.expectedAnnual / divisor).toFixed(2));
      const receivedAmt = receivedInfo ? Number(receivedInfo.amount.toFixed(2)) : 0;
      const clampedDay = Math.max(1, Math.min(daysInMonth, Number.isFinite(lastDay) ? lastDay : 28));
      const estimatedDate = receivedInfo?.latestDate
        ? receivedInfo.latestDate
        : `${ym}-${String(clampedDay).padStart(2, '0')}`;
      if (!receivedInfo && estimatedDate < todayStr) {
        const daysPast = Math.floor(
          (new Date(todayStr).getTime() - new Date(estimatedDate).getTime()) / 86400000
        );
        if (daysPast > 5) continue;
      }
      const status = receivedInfo
        ? 'Received'
        : estimatedDate < todayStr
        ? 'Pending'
        : 'Upcoming';

      const effectiveExpected = status === 'Received' ? receivedAmt : estAmt;
      totalExpected += effectiveExpected;
      totalReceived += receivedAmt;

      // Account by account: what each was paid, else the expected amount shared by the shares
      // each holds (the same amount a share)
      const accounts = (status === 'Received'
        ? Array.from(receivedInfo.byAccount.values())
        : (proj.accounts || []).map((a) => ({
            ...a,
            amount: proj.quantity > 0 ? (estAmt * a.quantity) / proj.quantity : 0,
          }))
      )
        .map((a) => ({
          key: a.key,
          accountName: a.accountName,
          brokerageName: a.brokerageName,
          quantity: a.quantity ?? null,
          amount: Number(a.amount.toFixed(2)),
        }))
        .sort((a, b) => b.amount - a.amount);

      items.push({
        symbol: sym,
        rawTicker: proj.rawTicker,
        accounts,
        assetType: proj.assetType,
        cadence: proj.cadence,
        monthKey: ym,
        monthLabel: shortMonth,
        estimatedDate,
        estimatedAmount: effectiveExpected,
        receivedAmount: receivedAmt,
        status,
        lastDate,
      });
    }

    items.sort(
      (a, b) =>
        a.estimatedDate.localeCompare(b.estimatedDate) ||
        b.estimatedAmount - a.estimatedAmount
    );

    return {
      monthKey: ym,
      monthLabel,
      shortMonth,
      totalExpected: Number(totalExpected.toFixed(2)),
      totalReceived: Number(totalReceived.toFixed(2)),
      totalRemaining: Number(Math.max(0, totalExpected - totalReceived).toFixed(2)),
      items,
    };
  };

  const upcomingThisMonth = buildUpcomingForMonth(currentYear, now.getUTCMonth() + 1);
  const nextMonthDate = new Date(Date.UTC(currentYear, now.getUTCMonth() + 1, 1));
  const upcomingNextMonth = buildUpcomingForMonth(
    nextMonthDate.getUTCFullYear(),
    nextMonthDate.getUTCMonth() + 1
  );

  return {
    currency: target,
    currentYear,
    nextYear,
    fxMissing,
    totals: {
      totalEarned: Number(totalEarned.toFixed(2)),
      totalEarnedYtd: Number(totalEarnedYtd.toFixed(2)),
      trailing12mEarned: Number(trailing12mEarned.toFixed(2)),
      trailingMonthlyAvg: Number((trailing12mEarned / 12).toFixed(2)),
      expectedNextYear: Number(expectedNextYearTotal.toFixed(2)),
      expectedNextYearMonthly: Number((expectedNextYearTotal / 12).toFixed(2)),
      portfolioForwardYieldPct,
      trailing12mYieldPct,
      totalPayoutCount: payouts.length,
      payingHoldingsCount: projectedBySymbol.length,
    },
    availableYears,
    yearlyBreakdown,
    monthlyByYear,
    trailing12Months,
    upcomingThisMonth,
    upcomingNextMonth,
    projectedBySymbol,
    yieldChanges,
    topLifetimeSymbols,
    byAccount,
    payouts: payoutsWithAssetType,
  };
}

/** The period for next year's estimate, which is not money earned. */
export const EXPECTED_PERIOD = 'EXPECTED';

/** The Dividends page showing the given period; all time has no address of its own. */
export const dividendsHref = (period = 'ALL') =>
  period === 'ALL' ? '/dividends' : `/dividends?period=${period.toLowerCase()}`;

/** The period in the address of the Dividends page. Anything unknown means all time. */
export function parseDividendPeriod(value) {
  const period = String(value || '').toUpperCase();
  return period === EXPECTED_PERIOD || /^\d{4}$/.test(period) ? period : 'ALL';
}

export const formatPayoutCount = (count) => `${count} ${count === 1 ? 'payout' : 'payouts'}`;

/**
 * Dividends earned in one year, or for all time with 'ALL', and which holdings paid them.
 * EXPECTED_PERIOD gives next year's estimate in the same shape, without payouts.
 */
export function dividendsForPeriod(analytics, period = 'ALL') {
  if (period === EXPECTED_PERIOD) {
    return {
      payouts: [],
      total: analytics.totals.expectedNextYear,
      payers: analytics.projectedBySymbol.map((p) => ({ symbol: p.symbol, total: p.expectedAnnual })),
    };
  }
  const payouts = analytics.payouts.filter(
    (p) => period === 'ALL' || p.date.startsWith(`${period}-`)
  );
  const bySymbol = new Map();
  for (const p of payouts) {
    const payer = bySymbol.get(p.symbol) || { symbol: p.symbol, total: 0, count: 0 };
    payer.total += p.displayAmount;
    payer.count += 1;
    bySymbol.set(p.symbol, payer);
  }
  return {
    payouts,
    total: Number(payouts.reduce((sum, p) => sum + p.displayAmount, 0).toFixed(2)),
    payers: Array.from(bySymbol.values(), (payer) => ({
      ...payer,
      total: Number(payer.total.toFixed(2)),
    })).sort((a, b) => b.total - a.total),
  };
}
