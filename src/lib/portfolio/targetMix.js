import { formatSymbol } from '@/utils/format';

// Saved with the login, which has to stay small.
export const MAX_TARGETS = 15;

/** A saved or submitted mix as [{ symbol, pct }]; null when it is not valid. */
export function normalizeTargetMix(value) {
  if (!Array.isArray(value) || value.length > MAX_TARGETS) return null;
  const mix = value.map((item) => ({
    symbol: String(item?.symbol || '').trim().toUpperCase(),
    pct: Math.round(Number(item?.pct) * 10) / 10,
  }));
  const isValid =
    mix.every(({ symbol, pct }) => /^[A-Z0-9.\-]{1,20}$/.test(symbol) && pct > 0 && pct <= 100) &&
    new Set(mix.map(({ symbol }) => symbol)).size === mix.length &&
    mix.reduce((sum, { pct }) => sum + pct, 0) <= 100.001;
  return isValid ? mix : null;
}

/** Investments held now, without cash, added up per symbol: Map of symbol to value. */
export function investedBySymbol(holdings = []) {
  const values = new Map();
  for (const holding of holdings) {
    const value = Number(holding.marketValueDisplay);
    if (!(value > 0) || String(holding.assetType || '').toLowerCase() === 'cash') continue;
    const symbol = formatSymbol(holding.ticker);
    values.set(symbol, (values.get(symbol) || 0) + value);
  }
  return values;
}

/**
 * How to spend new money so the investments get closest to the target, without selling anything.
 * What the target leaves open counts as `rest`.
 */
export function planNewMoney({ mix = [], values = new Map(), amount = 0 }) {
  const money = Math.max(0, Number(amount) || 0);
  const invested = Array.from(values.values()).reduce((sum, value) => sum + value, 0);
  const total = invested + money;
  const rows = mix.map(({ symbol, pct }) => {
    const value = values.get(symbol) || 0;
    return {
      symbol,
      targetPct: pct,
      nowPct: invested > 0 ? (value / invested) * 100 : 0,
      missing: Math.max(0, (total * pct) / 100 - value),
    };
  });
  const missing = rows.reduce((sum, row) => sum + row.missing, 0);
  const share = missing > money ? money / missing : 1;

  // Whole dollars that still add up to the amount.
  let given = 0;
  let exact = 0;
  const planned = rows.map(({ missing: gap, ...row }) => {
    exact += gap * share;
    const buy = Math.round(exact) - given;
    given += buy;
    return { ...row, buy };
  });
  return { rows: planned, rest: Math.max(0, Math.round(money) - given) };
}
