import { buildPortfolioSummary } from '@/lib/portfolio/calculator';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';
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
  let weightedYieldSum = 0;
  for (const h of summary.holdings) {
    const val = Math.max(0, Number(h.marketValueDisplay || 0));
    if (val <= 0) continue;
    const key = formatSymbol(h.ticker);
    const catalog = getInstrumentCatalogProfile(key);
    const divYieldPct =
      catalog?.dividendYieldPct !== null && catalog?.dividendYieldPct !== undefined
        ? Number(catalog.dividendYieldPct)
        : null;
    if (divYieldPct && divYieldPct > 0) {
      weightedYieldSum += val * divYieldPct;
    }

    if (!byTicker.has(key)) {
      byTicker.set(key, {
        ticker: key,
        securityName: h.securityName || key,
        assetType: h.assetType || 'Other',
        currency: h.currency || 'CAD',
        value: 0,
        costValue: 0,
        gainValue: 0,
        hasReliableGain: false,
        dividendYieldPct: divYieldPct,
      });
    }
    const entry = byTicker.get(key);
    entry.value += val;
    if (h.costBasisReliable && h.costTotalDisplay > 0 && h.unrealizedGainDisplay !== null) {
      entry.costValue += Number(h.costTotalDisplay || 0);
      entry.gainValue += Number(h.unrealizedGainDisplay || 0);
      entry.hasReliableGain = true;
    }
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
      returnPct:
        item.hasReliableGain && item.costValue > 0
          ? Number(((item.gainValue / item.costValue) * 100).toFixed(1))
          : null,
      dividendYieldPct:
        item.dividendYieldPct !== null && item.dividendYieldPct > 0
          ? Number(item.dividendYieldPct.toFixed(2))
          : null,
    }))
    .filter((item) => item.weightPct > 0)
    .sort((a, b) => b.weightPct - a.weightPct);

  const allTimeReturnPct =
    summary.totals?.unrealizedGainPct !== null &&
    summary.totals?.unrealizedGainPct !== undefined &&
    Number.isFinite(Number(summary.totals.unrealizedGainPct))
      ? Number(Number(summary.totals.unrealizedGainPct).toFixed(1))
      : null;

  const dividendYieldPct =
    totalHoldingsValue > 0 && weightedYieldSum > 0
      ? Number((weightedYieldSum / totalHoldingsValue).toFixed(2))
      : null;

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
    allTimeReturnPct,
    dividendYieldPct,
    holdings: holdingsPct,
    byAssetClass: normalizeAlloc(summary.allocations?.byAssetClass),
    byCurrency: normalizeAlloc(summary.allocations?.byCurrency),
    bySector: sectorRows.filter((item) => item.pct > 0),
  };
}
