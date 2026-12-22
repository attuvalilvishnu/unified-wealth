import { dayAfter, marketDayFrom } from '@/lib/market/marketHours';
import { convertCurrency } from '@/lib/portfolio/calculator';
import { formatSymbol } from '@/utils/format';

export function roundRecurringBucket(amount) {
  const abs = Math.abs(Number(amount || 0));
  if (!Number.isFinite(abs) || abs <= 0) return 0;
  if (abs < 10) return Math.round(abs * 2) / 2;
  if (abs < 100) return Math.round(abs);
  return Math.round(abs / 5) * 5;
}

export function getStockRecurringItems(items = []) {
  return (items || []).filter(
    (item) => item.isActive && item.executionCount >= 3 && item.cadence !== 'Periodic'
  );
}

export function groupStockRecurringItems(items = [], transactions = []) {
  const latestBuyBySymbol = new Map();
  for (const transaction of transactions || []) {
    const type = String(transaction?.transactionType || '').trim().toUpperCase();
    if (type !== 'BUY' && type !== 'PURCHASE') continue;

    const symbol = formatSymbol(transaction?.ticker || '');
    const currency = String(transaction?.currency || 'CAD').toUpperCase();
    const amount = Math.abs(Number(transaction?.totalAmount || 0));
    const date = String(transaction?.transactionDate || '').slice(0, 10);
    if (
      !symbol ||
      !Number.isFinite(amount) ||
      amount <= 0 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)
    ) {
      continue;
    }

    const key = `${symbol}::${currency}`;
    const previous = latestBuyBySymbol.get(key);
    if (
      !previous ||
      date > previous.date ||
      (date === previous.date && amount > previous.amount)
    ) {
      latestBuyBySymbol.set(key, { amount, date });
    }
  }

  const groups = new Map();
  for (const item of items || []) {
    const symbolKey = `${formatSymbol(item.ticker || '')}::${item.currency}`;
    const groupKey = `${item.accountId || item.accountName}::${symbolKey}`;
    if (!groups.has(groupKey)) {
      const latestBuy = latestBuyBySymbol.get(symbolKey);
      groups.set(groupKey, {
        id: groupKey,
        ticker: item.ticker,
        symbol: item.symbol,
        displayAmount: latestBuy
          ? roundRecurringBucket(latestBuy.amount)
          : item.typicalAmount,
        items: [],
      });
    }
    groups.get(groupKey).items.push(item);
  }
  return Array.from(groups.values());
}

const CADENCE_DAYS = { Daily: 1, Weekly: 7, 'Bi-weekly': 14, Monthly: 31 };
const MISSED_TURN_GRACE_DAYS = 5;
// A buy shows up a day or two late after a sync, so a turn counts as missed two market days later.
const MISSED_TURN_WAIT_WEEKDAYS = 2;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ASK_ABOUT_MISSED_DAYS = 30;
export const MAX_RECURRING_STATUSES = 100;

/** The same recurring buy whatever its amount: its account and symbol. */
export function recurringKey(item) {
  return `${item.accountId}::${item.symbol}`;
}

/**
 * What the member said about their recurring buys, as saved:
 * { [recurringKey]: { status: 'paused' | 'running', on: 'YYYY-MM-DD' } }. `paused` is from the day
 * it was marked; `running` answers that the buy expected `on` was missed but it goes on.
 */
export function readRecurringStatus(saved) {
  const out = {};
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return out;
  for (const [key, entry] of Object.entries(saved)) {
    if (Object.keys(out).length >= MAX_RECURRING_STATUSES) break;
    if (typeof key !== 'string' || key.length > 160 || !key.includes('::')) continue;
    if (!['paused', 'running'].includes(entry?.status) || !DATE.test(entry?.on || '')) continue;
    out[key] = { status: entry.status, on: entry.on };
  }
  return out;
}

function addWeekdays(dateStr, count) {
  const date = new Date(`${dateStr}T00:00:00Z`);
  for (let added = 0; added < count; ) {
    date.setUTCDate(date.getUTCDate() + 1);
    if (date.getUTCDay() !== 0 && date.getUTCDay() !== 6) added += 1;
  }
  return date.toISOString().slice(0, 10);
}

const nextDay = (dateStr) => {
  const date = new Date(`${dateStr}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
};

/** The first turn after `after` that passed without a buy, two market days on; null for none. */
function firstMissedTurn(item, after, todayStr) {
  const scheduled = { ...item, isActive: true };
  const turn = estimateNextRecurringDate(scheduled, new Date(`${nextDay(after)}T00:00:00Z`));
  return turn && addWeekdays(turn, MISSED_TURN_WAIT_WEEKDAYS) < todayStr ? turn : null;
}

function daysBetween(dateA, dateB) {
  const t1 = Date.parse(`${dateA}T00:00:00Z`);
  const t2 = Date.parse(`${dateB}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 0;
  return Math.abs(t2 - t1) / (24 * 60 * 60 * 1000);
}

function classifyCadence(gaps) {
  if (!gaps.length) return { cadence: 'Periodic', monthlyMultiplier: 1 };
  const sorted = [...gaps].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const medianGap =
    sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];

  if (medianGap <= 4) return { cadence: 'Daily', monthlyMultiplier: 21 };
  if (medianGap <= 9) return { cadence: 'Weekly', monthlyMultiplier: 4.33 };
  if (medianGap <= 17) return { cadence: 'Bi-weekly', monthlyMultiplier: 2.17 };
  if (medianGap <= 36) return { cadence: 'Monthly', monthlyMultiplier: 1 };
  return {
    cadence: 'Periodic',
    monthlyMultiplier: medianGap > 0 ? 30.4 / medianGap : 1,
  };
}

export function estimateNextRecurringDate(item, now = new Date()) {
  if (!item?.isActive || !item.lastDate) return null;
  const date = new Date(`${String(item.lastDate).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;

  const today = new Date(now);
  today.setUTCHours(0, 0, 0, 0);
  const cadenceDays = { Daily: 1, Weekly: 7, 'Bi-weekly': 14 }[item.cadence];
  if (cadenceDays) {
    const interval = cadenceDays * 24 * 60 * 60 * 1000;
    const elapsedIntervals = Math.ceil((today.getTime() - date.getTime()) / interval);
    const nextTime = date.getTime() + Math.max(1, elapsedIntervals) * interval;
    date.setTime(nextTime);
  } else if (item.cadence === 'Monthly') {
    const advanceMonth = () => {
      const day = date.getUTCDate();
      date.setUTCDate(1);
      date.setUTCMonth(date.getUTCMonth() + 1);
      const lastDay = new Date(
        Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)
      ).getUTCDate();
      date.setUTCDate(Math.min(day, lastDay));
    };
    advanceMonth();
    while (date < today) advanceMonth();
  } else {
    return null;
  }

  while (date.getUTCDay() === 0 || date.getUTCDay() === 6) {
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Detects recurring buy schedules grouped by brokerage from synced BUY/PURCHASE transactions.
 * Deduplicates same-day settlement duplicates (e.g. Questrade BUY + agent settlement row).
 */
export function detectRecurringPurchases(transactions = [], { now = new Date(), statuses = {} } = {}) {
  const todayStr = now.toISOString().slice(0, 10);

  // Step 1: Filter BUY/PURCHASE with ticker & non-zero amount, deduplicate same-day duplicates
  const dedupedByDay = new Map();

  for (const tx of transactions || []) {
    const type = String(tx?.transactionType || '').trim().toUpperCase();
    if (type !== 'BUY' && type !== 'PURCHASE') continue;

    const rawTicker = String(tx?.ticker || '').trim();
    if (!rawTicker) continue;

    const absAmt = Math.abs(Number(tx?.totalAmount || 0));
    if (!Number.isFinite(absAmt) || absAmt <= 0) continue;

    const dateStr = String(tx?.transactionDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;

    const bucket = roundRecurringBucket(absAmt);
    const symbolKey = formatSymbol(rawTicker) || rawTicker.toUpperCase();
    const accountId = String(tx?.accountId || tx?.accountName || 'unknown');
    const dayKey = `${accountId}::${symbolKey}::${dateStr}::${bucket}`;

    const existing = dedupedByDay.get(dayKey);
    const isExecutedOrder = /\bexecuted\s+order\b/i.test(String(tx?.description || ''));
    if (!existing || (isExecutedOrder && !existing.isExecutedOrder)) {
      dedupedByDay.set(dayKey, {
        brokerageName: tx?.brokerageName || 'Brokerage',
        accountId,
        accountName: tx?.accountName || 'Account',
        ticker: rawTicker,
        symbol: symbolKey,
        dateStr,
        amount: absAmt,
        bucket,
        currency: String(tx?.currency || 'CAD').toUpperCase(),
        isExecutedOrder,
      });
    }
  }

  // Step 2: Group by (brokerageName, accountId, symbol, bucket)
  const groups = new Map();
  for (const item of dedupedByDay.values()) {
    const groupKey = `${item.brokerageName}::${item.accountId}::${item.symbol}::${item.bucket}`;
    const current = groups.get(groupKey) || {
      id: groupKey,
      brokerageName: item.brokerageName,
      accountId: item.accountId,
      accountName: item.accountName,
      ticker: item.ticker,
      symbol: item.symbol,
      bucket: item.bucket,
      currency: item.currency,
      executions: [],
    };
    current.executions.push({ dateStr: item.dateStr, amount: item.amount });
    groups.set(groupKey, current);
  }

  const allItems = [];
  for (const g of groups.values()) {
    if (g.executions.length < 2) continue;

    g.executions.sort((a, b) => a.dateStr.localeCompare(b.dateStr));
    const gaps = [];
    for (let i = 1; i < g.executions.length; i++) {
      gaps.push(daysBetween(g.executions[i - 1].dateStr, g.executions[i].dateStr));
    }

    const { cadence, monthlyMultiplier } = classifyCadence(gaps);
    const avgAmount =
      g.executions.reduce((sum, e) => sum + e.amount, 0) / g.executions.length;
    const typicalAmount = g.bucket;
    const firstDate = g.executions[0].dateStr;
    const lastDate = g.executions[g.executions.length - 1].dateStr;
    const daysSinceLast = daysBetween(lastDate, todayStr);
    // Paused once it missed its turn: a few days late is allowed for weekends, holidays and
    // the time a sync takes; a buy without a regular schedule gets about six weeks.
    let isActive = daysSinceLast <= (CADENCE_DAYS[cadence] ?? 35) + MISSED_TURN_GRACE_DAYS;
    // What the member said, until a buy after it shows the schedule went on.
    const said = statuses[`${g.accountId}::${g.symbol}`];
    const saidNow = said && said.on >= lastDate ? said : null;
    if (saidNow) isActive = saidNow.status === 'running';
    // A regular one asks once a turn is missed, if it was not answered already. One missed more
    // than a month ago is not asked about any more: it shows as paused.
    const isRegular = cadence !== 'Periodic' && g.executions.length >= 3;
    const missedTurn =
      isRegular && saidNow?.status !== 'paused'
        ? firstMissedTurn(
            { cadence, lastDate },
            saidNow?.status === 'running' ? saidNow.on : lastDate,
            todayStr
          )
        : null;
    // Asked only while it should still be running: the activity says a buy gone quiet for longer
    // than its cadence and a few days was stopped, so it shows as paused without asking.
    const missedOn =
      missedTurn && isActive && daysBetween(missedTurn, todayStr) <= ASK_ABOUT_MISSED_DAYS ? missedTurn : null;

    allItems.push({
      id: g.id,
      brokerageName: g.brokerageName,
      accountId: g.accountId,
      accountName: g.accountName,
      ticker: g.ticker,
      symbol: g.symbol,
      currency: g.currency,
      typicalAmount: Number(typicalAmount.toFixed(2)),
      averageAmount: Number(avgAmount.toFixed(2)),
      cadence,
      estimatedMonthly: Number((typicalAmount * monthlyMultiplier).toFixed(2)),
      executionCount: g.executions.length,
      firstDate,
      lastDate,
      isActive,
      pausedByYou: saidNow?.status === 'paused',
      confirmedRunning: saidNow?.status === 'running',
      missedOn,
    });
  }

  // A pause is of the buy in the account, whatever its amount: it shows on its latest pattern only,
  // and an older amount of it stays a plain paused one.
  const latestByKey = new Map();
  for (const item of allItems) {
    const key = `${item.accountId}::${item.symbol}`;
    const latest = latestByKey.get(key);
    if (!latest || item.lastDate > latest.lastDate) latestByKey.set(key, item);
  }
  for (const item of allItems) {
    if (latestByKey.get(`${item.accountId}::${item.symbol}`) !== item) {
      item.pausedByYou = false;
      item.missedOn = null;
    }
  }

  allItems.sort(
    (a, b) =>
      Number(b.isActive) - Number(a.isActive) ||
      b.estimatedMonthly - a.estimatedMonthly ||
      a.symbol.localeCompare(b.symbol)
  );

  // Step 3: Group by brokerage
  const brokerMap = new Map();
  for (const item of allItems) {
    if (!brokerMap.has(item.brokerageName)) {
      brokerMap.set(item.brokerageName, {
        brokerageName: item.brokerageName,
        items: [],
        activeCount: 0,
        monthlyTotalsByCurrency: {},
      });
    }
    const bGroup = brokerMap.get(item.brokerageName);
    bGroup.items.push(item);
    if (item.isActive) {
      bGroup.activeCount += 1;
      bGroup.monthlyTotalsByCurrency[item.currency] =
        (bGroup.monthlyTotalsByCurrency[item.currency] || 0) + item.estimatedMonthly;
    }
  }

  const byBrokerage = Array.from(brokerMap.values()).sort((a, b) =>
    a.brokerageName.localeCompare(b.brokerageName)
  );

  return {
    byBrokerage,
    allItems,
    activeCount: allItems.filter((i) => i.isActive).length,
    totalCount: allItems.length,
  };
}

function isInternalCashAccount(acct) {
  const t = String(acct?.accountType || '').toUpperCase();
  const n = String(
    acct?.nickname || acct?.rawAccountName || acct?.accountName || ''
  ).toUpperCase();
  return (
    t === 'MSB' ||
    t === 'PERSONAL' ||
    t === 'CHEQUING' ||
    t === 'CHECKING' ||
    t === 'SAVINGS' ||
    t === 'CASH' ||
    n.includes('CASH') ||
    n.includes('CHEQUING')
  );
}

/**
 * Evaluates which account funds each recurring purchase and whether the account
 * has enough uninvested cash for the next payment (per-item and per-account batch).
 */
export function evaluateRecurringFunding({
  items = [],
  accounts = [],
  transactions = [],
  fxRate = null,
} = {}) {
  const rate = fxRate?.rate ?? (typeof fxRate === 'number' ? fxRate : null);
  const accountById = new Map((accounts || []).map((a) => [a.id, a]));

  // Find potential internal funding cash accounts per brokerage (e.g., Wealthsimple Cash / Chequing)
  const cashAccountByBroker = new Map();
  for (const acct of accounts || []) {
    if (!isInternalCashAccount(acct)) continue;
    const key = String(acct.brokerageName || '').toLowerCase();
    const existing = cashAccountByBroker.get(key);
    if (!existing || Number(acct.cashBalance || 0) > Number(existing.cashBalance || 0)) {
      cashAccountByBroker.set(key, acct);
    }
  }

  // Inspect recent funding/transfer transactions per account to see funding source hints
  const fundingHintByAccountId = new Map();
  for (const tx of transactions || []) {
    if (!tx?.accountId || fundingHintByAccountId.has(tx.accountId)) continue;
    const type = String(tx.transactionType || '').toUpperCase();
    if (
      type === 'INTERNAL_CASH_TRANSFER_IN' ||
      type === 'CONTRIBUTION' ||
      type === 'DEPOSIT'
    ) {
      const desc = String(tx.description || '').trim();
      fundingHintByAccountId.set(tx.accountId, {
        type,
        description: desc,
      });
    }
  }

  // Sum active recurring payment batch per account (converted to account's currency when needed)
  const activeBatchByAccount = new Map();
  for (const item of items || []) {
    if (!item?.isActive) continue;
    const acct = accountById.get(item.accountId);
    const targetCcy = (acct?.currency || item.currency || 'CAD').toUpperCase();
    const amt =
      convertCurrency(item.typicalAmount, item.currency || 'CAD', targetCcy, rate) ??
      Number(item.typicalAmount || 0);
    activeBatchByAccount.set(
      item.accountId,
      (activeBatchByAccount.get(item.accountId) || 0) + amt
    );
  }

  const byItemId = new Map();
  const byAccountId = new Map();

  for (const item of items || []) {
    const acct = accountById.get(item.accountId) || null;
    const acctCcy = (acct?.currency || item.currency || 'CAD').toUpperCase();
    const itemCcy = (item.currency || acctCcy).toUpperCase();
    const hasAccountAccess = Boolean(acct);

    const accountCashNative = acct ? Number(acct.cashBalance || 0) : null;
    const accountCashInItemCcy =
      accountCashNative != null
        ? convertCurrency(accountCashNative, acctCcy, itemCcy, rate)
        : null;

    const activeBatchNative = activeBatchByAccount.get(item.accountId) || 0;
    const shortfallAccountNative =
      accountCashNative != null ? Math.max(0, activeBatchNative - accountCashNative) : 0;

    const isInsufficientForItem =
      item.isActive &&
      accountCashInItemCcy != null &&
      accountCashInItemCcy + 0.005 < Number(item.typicalAmount || 0);

    const isInsufficientForAccount =
      item.isActive &&
      accountCashNative != null &&
      accountCashNative + 0.005 < activeBatchNative;

    const brokerKey = String(acct?.brokerageName || item.brokerageName || '').toLowerCase();
    const linkedCashAcct =
      cashAccountByBroker.get(brokerKey) &&
      cashAccountByBroker.get(brokerKey).id !== acct?.id
        ? cashAccountByBroker.get(brokerKey)
        : null;

    const hint = fundingHintByAccountId.get(item.accountId) || null;
    const paidFromLabel = acct
      ? `${acct.nickname || acct.accountName || acct.accountType} Cash`
      : item.accountName;

    let linkedSourceLabel = null;
    if (hint?.type === 'INTERNAL_CASH_TRANSFER_IN' && linkedCashAcct) {
      linkedSourceLabel = `${
        linkedCashAcct.nickname || linkedCashAcct.accountName
      } (${linkedCashAcct.currency})`;
    } else if (hint?.description && /chequing|checking|cash|bank|eft/i.test(hint.description)) {
      linkedSourceLabel = hint.description.slice(0, 42);
    }

    const status = !hasAccountAccess
      ? 'unknown'
      : !item.isActive
      ? 'paused'
      : isInsufficientForItem
      ? 'insufficient'
      : isInsufficientForAccount
      ? 'batch_shortfall'
      : 'covered';

    const info = {
      hasAccountAccess,
      paidFromLabel,
      linkedSourceLabel,
      linkedCashAccount: linkedCashAcct
        ? {
            id: linkedCashAcct.id,
            name: linkedCashAcct.nickname || linkedCashAcct.accountName,
            cashBalance: Number(linkedCashAcct.cashBalance || 0),
            currency: linkedCashAcct.currency || 'CAD',
          }
        : null,
      accountCashNative,
      accountCashCurrency: acctCcy,
      accountCashInItemCcy,
      activeBatchNative: Number(activeBatchNative.toFixed(2)),
      shortfallAccountNative: Number(shortfallAccountNative.toFixed(2)),
      isInsufficientForItem,
      isInsufficientForAccount,
      status,
    };

    byItemId.set(item.id, info);
    if (item.accountId && !byAccountId.has(item.accountId)) {
      byAccountId.set(item.accountId, info);
    }
  }

  return { byItemId, byAccountId };
}

const DEPOSIT_TYPES = new Set([
  'DEPOSIT',
  'CONTRIBUTION',
  'INTERNAL_CASH_TRANSFER_IN',
  'INTERNAL_TRANSFER',
  'TRANSFER_IN',
  'CASH_TRANSFER_IN',
  'TRANSFER',
]);

/** Whether money came into the account on the day of, or before, each of the last three buys. */
function isPaidByDeposit(item, transactions) {
  const inAccount = transactions.filter((tx) => tx.accountId === item.accountId);
  const dayOf = (tx) => String(tx.transactionDate || '').slice(0, 10);
  const depositDays = new Set(
    inAccount
      .filter(
        (tx) =>
          DEPOSIT_TYPES.has(String(tx.transactionType || '').toUpperCase()) &&
          Number(tx.totalAmount) > 0
      )
      .map(dayOf)
  );
  const buyDays = Array.from(
    new Set(
      inAccount
        .filter(
          (tx) =>
            ['BUY', 'PURCHASE'].includes(String(tx.transactionType || '').toUpperCase()) &&
            formatSymbol(tx.ticker) === item.symbol
        )
        .map(dayOf)
    )
  )
    .sort()
    .slice(-3);
  return (
    buyDays.length > 0 &&
    buyDays.every((day) => depositDays.has(day) || depositDays.has(dayAfter(day, -1)))
  );
}


/**
 * The recurring buys on each market day of the `days` days from `from` (YYYY-MM-DD), with the
 * accounts that will not have enough cash by then:
 * [{ day, items, short: [{ accountId, amount, currency }] }].
 */
export function recurringBuysBetween({
  transactions = [],
  accounts = [],
  fxRate = null,
  statuses = {},
  from,
  days,
}) {
  // One that missed its last turn was stopped, or goes on with another amount, unless the member
  // said it goes on.
  const items = getStockRecurringItems(
    detectRecurringPurchases(transactions, { now: new Date(`${from}T00:00:00Z`), statuses }).allItems
  ).filter(
    (item) =>
      item.confirmedRunning || daysBetween(item.lastDate, from) <= CADENCE_DAYS[item.cadence] + 5
  );
  const last = dayAfter(from, days - 1);
  const byDay = new Map();
  for (const item of items) {
    const market = item.currency === 'USD' ? 'us' : 'canada';
    for (let start = from; start <= last; ) {
      const planned = estimateNextRecurringDate(item, new Date(`${start}T00:00:00Z`));
      const day = planned && marketDayFrom(market, planned);
      if (!day || day > last) break;
      if (!byDay.has(day)) byDay.set(day, new Set());
      byDay.get(day).add(item);
      start = dayAfter(day);
    }
  }

  // Later buys have to be paid from what the earlier ones leave.
  const paidFromCash = [];
  return Array.from(byDay, ([day, dayItems]) => ({ day, items: [...dayItems] }))
    .sort((a, b) => a.day.localeCompare(b.day))
    .map(({ day, items: dayItems }) => {
      const needCash = dayItems.filter((item) => !isPaidByDeposit(item, transactions));
      paidFromCash.push(...needCash);
      const { byAccountId } = evaluateRecurringFunding({ items: paidFromCash, accounts, fxRate });
      const short = Array.from(new Set(needCash.map((item) => item.accountId)))
        .map((accountId) => ({ accountId, funding: byAccountId.get(accountId) }))
        .filter(({ funding }) => funding?.hasAccountAccess && funding.isInsufficientForAccount)
        .map(({ accountId, funding }) => ({
          accountId,
          amount: funding.shortfallAccountNative,
          currency: funding.accountCashCurrency,
        }));
      return { day, items: dayItems, short };
    });
}

/**
 * The recurring buys whose last turn passed without a buy, to ask the member whether they paused
 * them: [{ ...item, missedOn }].
 */
export function missedRecurringBuys(transactions = [], { statuses = {}, now = new Date() } = {}) {
  return detectRecurringPurchases(transactions, { now, statuses }).allItems.filter(
    (item) => item.missedOn
  );
}
