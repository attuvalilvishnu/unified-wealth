import { convertCurrency } from './calculator';

export function computeEstimatedHoldingReturn({
  ticker,
  transactions = [],
  currentValue,
  currentCostBasis = null,
  currency = 'CAD',
  usdToCadRate = null,
} = {}) {
  if (currentValue === null || currentValue === undefined) return null;
  const value = Number(currentValue);
  if (!Number.isFinite(value) || value < 0) return null;

  const tickerUpper = String(ticker || '').trim().toUpperCase();

  const inflowTypes = new Set([
    'CONTRIBUTION',
    'DEPOSIT',
    'INTERNAL_CASH_TRANSFER_IN',
    'TRANSFER_IN',
    'RESP_GRANT',
    'GRANT',
    'CESG',
  ]);
  const outflowTypes = new Set([
    'WITHDRAWAL',
    'INTERNAL_CASH_TRANSFER_OUT',
    'TRANSFER_OUT',
  ]);

  let netCostBasis = 0;
  let flowCount = 0;
  let fxMissingForFlow = false;

  for (const tx of transactions) {
    const txTicker = String(tx?.ticker || '').trim().toUpperCase();
    if (txTicker !== tickerUpper) continue;

    const type = String(tx?.transactionType || '').trim().toUpperCase();
    const amount = Number(tx?.totalAmount || 0);
    if (!Number.isFinite(amount) || amount === 0) continue;

    let signedAmount = null;
    if (inflowTypes.has(type)) {
      signedAmount = Math.abs(amount);
    } else if (outflowTypes.has(type)) {
      signedAmount = -Math.abs(amount);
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

    netCostBasis += converted;
    flowCount += 1;
  }

  const basis =
    currentCostBasis !== null && currentCostBasis !== undefined
      ? Number(currentCostBasis)
      : netCostBasis > 0
        ? netCostBasis
        : null;

  if (basis === null || basis <= 0) return null;

  const totalReturnValue = value - basis;
  return {
    totalReturnValue,
    totalReturnPct: (totalReturnValue / basis) * 100,
  };
}