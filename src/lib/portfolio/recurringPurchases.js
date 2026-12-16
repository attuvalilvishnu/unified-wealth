import { formatSymbol } from '@/utils/format';

export function roundRecurringBucket(amount) {
  const abs = Math.abs(Number(amount || 0));
  if (!Number.isFinite(abs) || abs <= 0) return 0;
  if (abs < 10) return Math.round(abs * 2) / 2;
  if (abs < 100) return Math.round(abs);
  return Math.round(abs / 5) * 5;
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

/**
 * Detects recurring buy schedules grouped by brokerage from synced BUY/PURCHASE transactions.
 * Deduplicates same-day settlement duplicates (e.g. Questrade BUY + agent settlement row).
 */
export function detectRecurringPurchases(transactions = [], { now = new Date() } = {}) {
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
    const isActive = daysSinceLast <= 21;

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
    });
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
