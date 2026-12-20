/**
 * Pairs automatic CAD <-> USD currency conversion legs (e.g. Questrade FXT
 * "CONVERSION - CAD/USD" pairs) and estimates total FX spread/fees paid
 * across All-Time, Yearly, and Monthly periods.
 */

const DEFAULT_MID_USD_TO_CAD = 1.432;

export function isFxConversionTx(tx) {
  if (!tx) return false;
  const type = String(tx.transactionType || tx.transaction_type || '').toUpperCase();
  const desc = String(tx.description || '').toUpperCase();
  return type.includes('FX') || desc.includes('CONVERSION');
}

/**
 * Pairs negative and positive FXT legs on the same account + date where
 * the ratio looks like a CAD/USD conversion (1.15x - 1.75x).
 */
export function buildFxConversionSummary({
  transactions = [],
  fxRate = null,
  today = new Date(),
} = {}) {
  const midRate =
    Number(fxRate?.rate) > 0
      ? Number(fxRate.rate)
      : typeof fxRate === 'number' && fxRate > 0
        ? fxRate
        : DEFAULT_MID_USD_TO_CAD;

  const fxTxs = (transactions || [])
    .filter(isFxConversionTx)
    .map((tx) => ({
      ...tx,
      dateKey: String(tx.transactionDate || tx.transaction_date || '').slice(0, 10),
      amountNum: Number(tx.totalAmount ?? tx.total_amount ?? 0),
      feesNum: Math.abs(Number(tx.fees || 0)),
    }))
    .filter((tx) => tx.dateKey && Number.isFinite(tx.amountNum) && tx.amountNum !== 0);

  // Group by accountId + dateKey to pair -CAD leg with +USD leg
  const buckets = new Map();
  for (const tx of fxTxs) {
    const key = `${tx.accountId || tx.accountName || 'acct'}|${tx.dateKey}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tx);
  }

  const conversions = [];

  for (const group of buckets.values()) {
    const negatives = group.filter((t) => t.amountNum < 0).sort((a, b) => a.amountNum - b.amountNum);
    const positives = group.filter((t) => t.amountNum > 0).sort((a, b) => b.amountNum - a.amountNum);
    const usedPos = new Set();

    for (const neg of negatives) {
      const outAmt = Math.abs(neg.amountNum);
      let bestIdx = -1;
      let bestDiff = Infinity;

      for (let i = 0; i < positives.length; i += 1) {
        if (usedPos.has(i)) continue;
        const inAmt = positives[i].amountNum;
        const ratio = outAmt / inAmt;
        // Typical CAD->USD rate is ~1.15 - 1.75; USD->CAD is ~0.55 - 0.90
        if ((ratio >= 1.15 && ratio <= 1.75) || (ratio >= 0.55 && ratio <= 0.9)) {
          const expectedRatio = ratio >= 1 ? midRate : 1 / midRate;
          const diff = Math.abs(ratio - expectedRatio);
          if (diff < bestDiff) {
            bestDiff = diff;
            bestIdx = i;
          }
        }
      }

      if (bestIdx >= 0) {
        usedPos.add(bestIdx);
        const pos = positives[bestIdx];
        const inAmt = pos.amountNum;
        const isCadToUsd = outAmt > inAmt;
        const cadAmount = isCadToUsd ? outAmt : inAmt;
        const usdAmount = isCadToUsd ? inAmt : outAmt;
        const impliedRate = usdAmount > 0 ? cadAmount / usdAmount : midRate;
        const explicitFees = neg.feesNum + pos.feesNum;
        const spreadCostCad = isCadToUsd
          ? Math.max(0, cadAmount - usdAmount * midRate)
          : Math.max(0, usdAmount * midRate - cadAmount);
        const totalCostCad = Number((spreadCostCad + explicitFees).toFixed(2));
        const spreadPct =
          usdAmount * midRate > 0 ? (spreadCostCad / (usdAmount * midRate)) * 100 : 0;

        conversions.push({
          id: `${neg.id}-${pos.id}`,
          date: neg.dateKey,
          year: neg.dateKey.slice(0, 4),
          month: neg.dateKey.slice(0, 7),
          accountId: neg.accountId || pos.accountId || null,
          brokerageName: neg.brokerageName || 'Brokerage',
          accountName: neg.accountName || 'Account',
          direction: isCadToUsd ? 'CAD → USD' : 'USD → CAD',
          cadAmount: Number(cadAmount.toFixed(2)),
          usdAmount: Number(usdAmount.toFixed(2)),
          impliedRate: Number(impliedRate.toFixed(4)),
          midRate: Number(midRate.toFixed(4)),
          spreadPct: Number(spreadPct.toFixed(2)),
          spreadCostCad: Number(spreadCostCad.toFixed(2)),
          explicitFees: Number(explicitFees.toFixed(2)),
          costCad: totalCostCad,
          description: neg.description || pos.description || 'Currency conversion',
          negLeg: {
            id: neg.id,
            transactionType: neg.transactionType || neg.transaction_type || 'FXT',
            amount: Number(neg.amountNum.toFixed(2)),
            currency: neg.currency || (isCadToUsd ? 'CAD' : 'USD'),
            fees: Number(neg.feesNum.toFixed(2)),
            description: neg.description || '',
            date: neg.transactionDate || neg.transaction_date || neg.dateKey,
          },
          posLeg: {
            id: pos.id,
            transactionType: pos.transactionType || pos.transaction_type || 'FXT',
            amount: Number(pos.amountNum.toFixed(2)),
            currency: pos.currency || (isCadToUsd ? 'USD' : 'CAD'),
            fees: Number(pos.feesNum.toFixed(2)),
            description: pos.description || '',
            date: pos.transactionDate || pos.transaction_date || pos.dateKey,
          },
        });
      }
    }
  }

  conversions.sort((a, b) => b.date.localeCompare(a.date));

  const currentYear = String(today.getFullYear());
  const currentMonth = `${currentYear}-${String(today.getMonth() + 1).padStart(2, '0')}`;

  const summarize = (list) => ({
    count: list.length,
    cadConverted: Number(list.reduce((s, c) => s + c.cadAmount, 0).toFixed(2)),
    usdConverted: Number(list.reduce((s, c) => s + c.usdAmount, 0).toFixed(2)),
    costCad: Number(list.reduce((s, c) => s + c.costCad, 0).toFixed(2)),
  });

  const byMonthMap = new Map();
  const byYearMap = new Map();
  for (const c of conversions) {
    if (!byMonthMap.has(c.month)) byMonthMap.set(c.month, []);
    byMonthMap.get(c.month).push(c);
    if (!byYearMap.has(c.year)) byYearMap.set(c.year, []);
    byYearMap.get(c.year).push(c);
  }

  const byMonth = Array.from(byMonthMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, list]) => ({ month, ...summarize(list) }));

  const byYear = Array.from(byYearMap.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([year, list]) => ({ year, ...summarize(list) }));

  return {
    midRate: Number(midRate.toFixed(4)),
    allTime: summarize(conversions),
    thisYear: summarize(conversions.filter((c) => c.year === currentYear)),
    thisMonth: summarize(conversions.filter((c) => c.month === currentMonth)),
    byYear,
    byMonth,
    conversions,
  };
}
