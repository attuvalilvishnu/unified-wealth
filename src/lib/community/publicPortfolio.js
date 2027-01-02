import { buildPortfolioSummary, computeInvestmentReturn } from '@/lib/portfolio/calculator';
import { computeDayChange, findDayChange, quoteSymbolOf } from '@/lib/portfolio/dayChange';
import { computePortfolioSectorBreakdown } from '@/lib/portfolio/sectorBreakdown';
import { profileFor } from '@/lib/market/profileFor';
import { formatSymbol } from '@/utils/format';

// Below this share of holdings with a known yield, the portfolio's yield would be a guess.
const MIN_YIELD_COVERAGE = 0.75;

function toCents(value) {
  return Number.isFinite(value) ? Number(value.toFixed(2)) : null;
}

/** Today's yield when there is a price of the same instrument, else Yahoo's from its profile. */
function dividendYieldOf(holding, quotes, fundProfiles) {
  if (['crypto', 'cash'].includes(String(holding.assetType || '').toLowerCase())) return 0;
  const quote = quotes[quoteSymbolOf(holding)];
  if (Number.isFinite(quote?.dividendYieldPct) && quote.currency === holding.currency) {
    return quote.dividendYieldPct;
  }
  const live = profileFor(fundProfiles, holding.ticker)?.dividendYieldPct;
  return Number.isFinite(live) ? live : null;
}

/**
 * Computes a percentage-only portfolio breakdown for sharing with other users.
 * Never returns share quantities, prices, cost basis, account IDs or the value of a position.
 * `includeTotals` adds two dollar amounts, and must only be set when the owner has allowed it.
 */
export function buildPercentageOnlyPortfolio({
  holdings = [],
  accounts = [],
  transactions = [],
  quotes = {},
  fxRate = null,
  includeTotals = false,
  // Each holding's sectors from live sources (getFundProfiles)
  fundProfiles = {},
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

  const dayChange = computeDayChange({ holdings: summary.holdings, quotes });

  // Consolidate by ticker
  const byTicker = new Map();
  let weightedYieldSum = 0;
  let knownYieldValue = 0;
  for (const h of summary.holdings) {
    const val = Math.max(0, Number(h.marketValueDisplay || 0));
    if (val <= 0) continue;
    const key = formatSymbol(h.ticker);
    const divYieldPct = dividendYieldOf(h, quotes, fundProfiles);
    if (divYieldPct !== null) {
      weightedYieldSum += val * divYieldPct;
      knownYieldValue += val;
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
        dayReturnPct: null,
      });
    }
    const entry = byTicker.get(key);
    entry.value += val;
    // Only the day shown for the whole portfolio; crypto can also have traded at the weekend.
    const change = findDayChange(h, quotes);
    if (change && change.day === dayChange?.day) {
      entry.dayReturnPct = Number(change.pct.toFixed(2));
    }
    if (h.costBasisReliable && h.costTotalNative > 0 && h.unrealizedGainDisplay !== null) {
      entry.costValue += val - Number(h.unrealizedGainDisplay);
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
      dayReturnPct: item.dayReturnPct,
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

  // Same calculation as the Portfolio page, so people see the figure the owner sees.
  const { estimate: allTimeReturn, mayMissOlderDeposits } = computeInvestmentReturn({
    accounts,
    holdings,
    transactions,
    fxRate,
    displayCurrency: 'CAD',
  });
  const allTimeReturnPct = allTimeReturn ? Number(allTimeReturn.totalReturnPct.toFixed(1)) : null;

  const dividendYieldPct =
    knownYieldValue > 0 && knownYieldValue >= totalHoldingsValue * MIN_YIELD_COVERAGE
      ? Number((weightedYieldSum / knownYieldValue).toFixed(2))
      : null;

  const normalizeAlloc = (list = []) =>
    list
      .map((item) => ({
        label: item.label || item.name,
        pct: Number(Number(item.pct ?? item.weightPct ?? 0).toFixed(1)),
      }))
      .filter((item) => item.pct > 0);

  const sectorRows = computePortfolioSectorBreakdown(summary.holdings, fundProfiles).map((item) => ({
    label: item.label,
    pct:
      totalHoldingsValue > 0
        ? Number(((Number(item.value || 0) / totalHoldingsValue) * 100).toFixed(1))
        : 0,
  }));

  return {
    totalSymbols: holdingsPct.length,
    dayReturnPct: dayChange ? Number(dayChange.pct.toFixed(2)) : null,
    dayReturnDate: dayChange?.day || null,
    allTimeReturnPct,
    allTimeReturnMayMissDeposits: Boolean(mayMissOlderDeposits),
    dividendYieldPct,
    ...(includeTotals === true && {
      totals: {
        currency: 'CAD',
        portfolioValue: toCents(summary.totals.totalPortfolioDisplay),
        allTimeReturn: toCents(allTimeReturn?.totalReturnValue),
      },
    }),
    holdings: holdingsPct,
    byAssetClass: normalizeAlloc(summary.allocations?.byAssetClass),
    byCurrency: normalizeAlloc(summary.allocations?.byCurrency),
    bySector: sectorRows.filter((item) => item.pct > 0),
  };
}
