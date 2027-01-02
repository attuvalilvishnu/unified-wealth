import { convertCurrency } from '@/lib/portfolio/calculator';
import { profileFor } from '@/lib/market/profileFor';
import { formatSymbol } from '@/utils/format';

const WITHHOLDING_RATE = 0.15; // 15% US-Canada treaty withholding rate

export function classifyAccountBucket({ accountType, accountName }) {
  // The name can be anything the user likes, so it only counts without a registered type.
  const byType = bucketOf(accountType);
  return byType === 'TAXABLE' ? bucketOf(accountName) : byType;
}

function bucketOf(text) {
  const upper = String(text || '').toUpperCase();
  if (upper.includes('RRSP') || upper.includes('RRIF') || upper.includes('LIRA')) {
    return 'RRSP';
  }
  if (upper.includes('TFSA')) return 'TFSA';
  if (upper.includes('FHSA')) return 'FHSA';
  if (upper.includes('RESP')) return 'RESP';
  return 'TAXABLE';
}

/**
 * Analyzes US-listed holdings across Canadian registered vs. non-registered accounts
 * to highlight 15% IRS dividend withholding tax exposure (exempt in RRSP, unrecoverable in TFSA/FHSA/RESP).
 */
export function analyzeTaxLocation({
  holdings = [],
  fxRate = null,
  displayCurrency = 'CAD',
  // Each holding's dividend yield from live sources (Yahoo), by symbol: see fundProfiles
  profiles = {},
}) {
  const usdToCad = Number(fxRate?.rate) > 0 ? Number(fxRate.rate) : 1.432;
  const target = displayCurrency === 'USD' ? 'USD' : 'CAD';

  let rrspUsValue = 0;
  let unrecoverableUsValue = 0;
  let taxableUsValue = 0;
  let estAnnualWithholdingDrag = 0;
  const flaggedPositions = [];

  for (const h of holdings) {
    const curr = (h.currency || 'CAD').toUpperCase();
    const assetType = (h.assetType || '').toUpperCase();
    if (curr !== 'USD' || assetType === 'CASH') continue;

    const mvNative = Number(
      h.marketValueNative ??
        h.marketValue ??
        (h.currentPrice ? Number(h.quantity || 0) * Number(h.currentPrice) : 0)
    );
    if (!Number.isFinite(mvNative) || mvNative <= 0) continue;

    const mvDisplay = convertCurrency(mvNative, 'USD', target, usdToCad) ?? 0;
    const bucket = classifyAccountBucket(h);
    const divProfile = profileFor(profiles, h.ticker);
    const annualYield = Number(divProfile?.dividendYieldPct || 0) / 100;
    const estAnnualDiv = mvDisplay * annualYield;
    const estTaxDrag = estAnnualDiv * WITHHOLDING_RATE;

    if (bucket === 'RRSP') {
      rrspUsValue += mvDisplay;
    } else if (bucket === 'TFSA' || bucket === 'FHSA' || bucket === 'RESP') {
      unrecoverableUsValue += mvDisplay;
      estAnnualWithholdingDrag += estTaxDrag;
      flaggedPositions.push({
        id: h.id,
        ticker: formatSymbol(h.ticker),
        accountType: bucket,
        accountName: h.accountName,
        marketValueDisplay: mvDisplay,
        yieldPct: divProfile?.dividendYieldPct || 0,
        estTaxDrag,
      });
    } else {
      taxableUsValue += mvDisplay;
    }
  }

  flaggedPositions.sort((a, b) => b.estTaxDrag - a.estTaxDrag || b.marketValueDisplay - a.marketValueDisplay);

  return {
    rrspUsValue,
    unrecoverableUsValue,
    taxableUsValue,
    totalUsValue: rrspUsValue + unrecoverableUsValue + taxableUsValue,
    estAnnualWithholdingDrag,
    flaggedPositions: flaggedPositions.slice(0, 6),
    flaggedCount: flaggedPositions.length,
  };
}
