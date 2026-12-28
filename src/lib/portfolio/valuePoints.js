import { computeNetExternalFlows, excludeOwnTransfers } from './calculator';

const DAY_MS = 24 * 60 * 60 * 1000;
export const dayOf = (date) => String(date || '').slice(0, 10);
const timeOf = (date) => Date.parse(`${dayOf(date)}T00:00:00Z`);

/**
 * Values recorded by the app, plus past values rebuilt from the brokerages' transactions or
 * estimated by SnapTrade. Leaves out the rough estimates of earlier versions.
 */
export function recordedPoints(snapshots = [], currency = 'CAD') {
  return snapshots
    .filter((s) => s.snapshotSource !== 'tx_backfill')
    .map((s) => ({
      date: dayOf(s.snapshotDate),
      time: timeOf(s.snapshotDate),
      isEstimate: s.snapshotSource === 'snaptrade_history',
      isRebuilt: s.snapshotSource === 'rebuilt',
      netDeposits:
        currency === 'USD' ? Number(s.netDepositsCad) / Number(s.fxRateUsed) : Number(s.netDepositsCad),
      value: Number(currency === 'USD' ? s.totalValueUsd : s.totalValueCad),
      byBrokerage: s.byBrokerage || null,
    }))
    .filter((p) => Number.isFinite(p.time) && p.value > 0)
    .sort((a, b) => a.time - b.time);
}

/** The points of the last `days` days; all of them without `days`. */
export function pointsWithin(points, days) {
  const last = points[points.length - 1];
  return days && last ? points.filter((p) => p.time >= last.time - days * DAY_MS) : points;
}

/**
 * Brokers whose holdings were all added by hand (a group plan such as Manulife's): they have no
 * deposits on record, so what they hold counts as money put in, not as a gain.
 */
export function handAddedBrokerages(holdings = []) {
  const manual = new Set();
  const other = new Set();
  for (const h of holdings) {
    if (!h?.brokerageName) continue;
    (h.source === 'manual' ? manual : other).add(h.brokerageName);
  }
  return [...manual].filter((name) => !other.has(name));
}

/**
 * Returns a function giving the net deposits between two of the points, or null if unknown.
 * The value of brokers added by hand (`handAdded`) counts as put in when it comes or changes:
 * from each day's split by broker, none before it was recorded.
 */
export function createFlowBetween({
  points,
  transactions,
  currency,
  usdToCadRate,
  handAdded = [],
  // Growth in value their statements show ([{ addedOn, growth }], CAD): a gain, not put in
  handAddedGrowth = [],
}) {
  const flows = excludeOwnTransfers(transactions);
  const valueKey = currency === 'USD' ? 'valueUsd' : 'valueCad';
  const handAddedValue = (point) =>
    handAdded.reduce((sum, name) => sum + (Number(point?.byBrokerage?.[name]?.[valueKey]) || 0), 0);
  const toCurrency = (cad) => (currency === 'USD' && usdToCadRate ? cad / usdToCadRate : cad);
  const growthBetween = (from, to) =>
    handAddedGrowth
      .filter((item) => item.addedOn && item.addedOn > from.date && item.addedOn <= to.date)
      .reduce((sum, item) => sum + toCurrency(item.growth), 0);
  const handAddedFlow = (from, to) =>
    handAddedValue(to) - handAddedValue(from) - growthBetween(from, to);
  const lastRebuiltPoint = points.filter((p) => p.isRebuilt).at(-1);
  return (from, to) => {
    // Rebuilt values also count holdings that were moved in or were there from the start.
    if (from.isRebuilt && to.isRebuilt) return to.netDeposits - from.netDeposits + handAddedFlow(from, to);
    const lastRebuilt = from.isRebuilt && lastRebuiltPoint;
    const counted = lastRebuilt ? lastRebuilt.netDeposits - from.netDeposits : 0;
    const start = (lastRebuilt || from).date;
    const { netFlows, fxMissing } = computeNetExternalFlows(
      flows.filter((tx) => {
        const date = dayOf(tx.transactionDate);
        return date > start && date <= to.date;
      }),
      currency,
      usdToCadRate
    );
    return fxMissing ? null : counted + netFlows + handAddedFlow(from, to);
  };
}

/**
 * What the market and dividends added over the last `days` days, without deposits. The percentage
 * is measured against the money that was invested, each deposit counting for the time it was there.
 */
export function computePeriodReturn({
  snapshots,
  transactions,
  currency,
  usdToCadRate,
  days,
  handAdded = [],
  handAddedGrowth = [],
}) {
  const points = pointsWithin(recordedPoints(snapshots, currency), days);
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const flowBetween = createFlowBetween({
    points,
    transactions,
    currency,
    usdToCadRate,
    handAdded,
    handAddedGrowth,
  });
  const deposits = flowBetween(first, last);
  if (deposits === null) return null;

  let invested = first.value;
  for (let i = 1; i < points.length; i += 1) {
    const share = (last.time - points[i].time) / (last.time - first.time);
    invested += flowBetween(points[i - 1], points[i]) * share;
  }
  const gain = last.value - first.value - deposits;
  return { gain, pct: invested > 0 ? (gain / invested) * 100 : null, since: first.date };
}

/**
 * Net deposits month by month (CAD), counted the way the Portfolio value chart counts them: the
 * values rebuilt from the brokerage records (holdings moved in or there from the start included),
 * then the deposits and withdrawals recorded after them. Returns a Map of 'YYYY-MM' to amount.
 */
export function netDepositsByMonth({ snapshots = [], transactions = [], usdToCadRate }) {
  const byMonth = new Map();
  const add = (date, amount) => {
    const month = dayOf(date).slice(0, 7);
    if (!amount || !/^\d{4}-\d{2}$/.test(month)) return;
    byMonth.set(month, (byMonth.get(month) || 0) + amount);
  };
  const rebuilt = recordedPoints(snapshots, 'CAD').filter(
    (p) => p.isRebuilt && Number.isFinite(p.netDeposits),
  );
  let counted = 0;
  for (const p of rebuilt) {
    add(p.date, p.netDeposits - counted);
    counted = p.netDeposits;
  }
  const after = rebuilt.at(-1)?.date || '';
  for (const tx of excludeOwnTransfers(transactions)) {
    if (dayOf(tx.transactionDate) <= after) continue;
    const { netFlows, flowCount, fxMissing } = computeNetExternalFlows([tx], 'CAD', usdToCadRate);
    if (flowCount && !fxMissing) add(tx.transactionDate, netFlows);
  }
  return byMonth;
}
