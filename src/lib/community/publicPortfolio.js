import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import { formatSymbol } from '@/utils/format';

/**
 * Computes a strictly percentage-only portfolio breakdown for sharing with other users.
 * Never returns dollar balances, share quantities, prices, cost basis, or account IDs.
 */
export function buildPercentageOnlyPortfolio({
  holdings = [],
  accounts = [],
  fxRate = null,
}) {
  const summary = buildPortfolioSummary({
    holdings,
    accounts,
    fxRate,
    displayCurrency: 'CAD',
  });

  const totalHoldingsValue = summary.holdings.reduce(
    (sum, h) => sum + Math.max(0, Number(h.marketValueDisplay || 0)),
    0
  );

  // Consolidate by ticker
  const byTicker = new Map();
  for (const h of summary.holdings) {
    const val = Math.max(0, Number(h.marketValueDisplay || 0));
    if (val <= 0) continue;
    const key = formatSymbol(h.ticker);
    if (!byTicker.has(key)) {
      byTicker.set(key, {
        ticker: key,
        securityName: h.securityName || key,
        assetType: h.assetType || 'Other',
        currency: h.currency || 'CAD',
        value: 0,
      });
    }
    byTicker.get(key).value += val;
  }

  const holdingsPct = Array.from(byTicker.values())
    .map((item) => ({
      ticker: item.ticker,
      securityName: item.securityName,
      assetType: item.assetType,
      currency: item.currency,
      weightPct:
        totalHoldingsValue > 0
          ? Number(((item.value / totalHoldingsValue) * 100).toFixed(1))
          : 0,
    }))
    .filter((item) => item.weightPct > 0)
    .sort((a, b) => b.weightPct - a.weightPct);

  const normalizeAlloc = (list = []) =>
    list
      .map((item) => ({
        label: item.label || item.name,
        pct: Number(Number(item.pct ?? item.weightPct ?? 0).toFixed(1)),
      }))
      .filter((item) => item.pct > 0);

  const sectorRows = computePortfolioSectorBreakdown(summary.holdings).map((item) => ({
    label: item.label,
    pct:
      totalHoldingsValue > 0
        ? Number(((Number(item.value || 0) / totalHoldingsValue) * 100).toFixed(1))
        : 0,
  }));

  return {
    totalSymbols: holdingsPct.length,
    holdings: holdingsPct,
    byAssetClass: normalizeAlloc(summary.allocations?.byAssetClass),
    byCurrency: normalizeAlloc(summary.allocations?.byCurrency),
    bySector: sectorRows.filter((item) => item.pct > 0),
  };
}
