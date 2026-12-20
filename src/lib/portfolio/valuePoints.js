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
    }))
    .filter((p) => Number.isFinite(p.time) && p.value > 0)
    .sort((a, b) => a.time - b.time);
}

/** The points of the last `days` days; all of them without `days`. */
export function pointsWithin(points, days) {
  const last = points[points.length - 1];
  return days && last ? points.filter((p) => p.time >= last.time - days * DAY_MS) : points;
}

/** Returns a function giving the net deposits between two of the points, or null if unknown. */
export function createFlowBetween({ points, transactions, currency, usdToCadRate }) {
  const flows = excludeOwnTransfers(transactions);
  const lastRebuiltPoint = points.filter((p) => p.isRebuilt).at(-1);
  return (from, to) => {
    // Rebuilt values also count holdings that were moved in or were there from the start.
    if (from.isRebuilt && to.isRebuilt) return to.netDeposits - from.netDeposits;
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
    return fxMissing ? null : counted + netFlows;
  };
}

/**
 * What the market and dividends added over the last `days` days, without deposits. The percentage
 * is measured against the money that was invested, each deposit counting for the time it was there.
 */
export function computePeriodReturn({ snapshots, transactions, currency, usdToCadRate, days }) {
  const points = pointsWithin(recordedPoints(snapshots, currency), days);
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const flowBetween = createFlowBetween({ points, transactions, currency, usdToCadRate });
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
