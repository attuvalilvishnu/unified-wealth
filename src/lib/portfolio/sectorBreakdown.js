import { getInstrumentCatalogProfile } from '@/lib/market/etfCatalog';

function fallbackSectorBucket(holding, profile) {
  const assetRaw = String(holding?.assetType || profile?.assetType || '').toLowerCase();
  if (assetRaw === 'crypto') return 'Crypto';
  if (assetRaw === 'bond' || assetRaw === 'bonds' || assetRaw === 'fixed income') {
    return 'Fixed Income';
  }
  if (assetRaw === 'real estate' || assetRaw === 'reit') return 'Real Estate';
  if (assetRaw === 'cash') return 'Cash';

  const category = String(profile?.category || '').trim();
  if (category && /tech|semiconductor|software|ai/i.test(category)) {
    return 'Information Technology';
  }
  if (category && /financial|bank/i.test(category)) {
    return 'Financials';
  }
  if (category && /energy|oil|gas/i.test(category)) {
    return 'Energy';
  }
  if (category && /utility|utilities/i.test(category)) {
    return 'Utilities';
  }
  if (category && /dividend|broad|equity|s&p|nasdaq/i.test(category)) {
    return 'Broad Equity';
  }

  return assetRaw === 'equity' || assetRaw === 'stock' || assetRaw === 'stocks'
    ? 'Other Equity'
    : 'Other';
}

/**
 * Computes look-through sector exposure across a list of portfolio holdings
 * using each security's marketValueDisplay and curated/ETF sector allocations.
 *
 * @param {Array} holdings
 * @returns {Array<{ label: string, value: number }>}
 */
export function computePortfolioSectorBreakdown(holdings = []) {
  if (!Array.isArray(holdings) || holdings.length === 0) return [];

  const totals = new Map();
  const addWeight = (label, value) => {
    if (!label || !Number.isFinite(value) || value <= 0) return;
    totals.set(label, (totals.get(label) || 0) + value);
  };

  for (const h of holdings) {
    const mv = Number(h?.marketValueDisplay ?? h?.marketValue ?? 0);
    if (!Number.isFinite(mv) || mv <= 0) continue;

    const ticker = String(h?.ticker || '').trim();
    const profile = ticker ? getInstrumentCatalogProfile(ticker) : null;
    const sectors = Array.isArray(profile?.sectorAllocation)
      ? profile.sectorAllocation.filter((s) => Number(s?.weightPct) > 0)
      : [];

    if (sectors.length > 0) {
      const weightSum = sectors.reduce((sum, s) => sum + Number(s.weightPct || 0), 0);
      if (weightSum > 0) {
        const scale = weightSum > 100 ? 100 / weightSum : 1;
        let allocated = 0;
        for (const sec of sectors) {
          const share = (Number(sec.weightPct) * scale) / 100;
          const part = mv * share;
          allocated += part;
          addWeight(sec.name, part);
        }
        if (weightSum < 99 && mv - allocated > 0.01) {
          addWeight('Other', mv - allocated);
        }
        continue;
      }
    }

    addWeight(fallbackSectorBucket(h, profile), mv);
  }

  const sorted = Array.from(totals.entries())
    .map(([label, value]) => ({ label, value }))
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);

  if (sorted.length <= 8) return sorted;

  const top = sorted.slice(0, 8);
  const restVal = sorted.slice(8).reduce((sum, item) => sum + item.value, 0);
  if (restVal > 0) {
    const existingOtherIdx = top.findIndex((item) => item.label === 'Other');
    if (existingOtherIdx >= 0) {
      top[existingOtherIdx] = {
        ...top[existingOtherIdx],
        value: top[existingOtherIdx].value + restVal,
      };
    } else {
      top.push({ label: 'Other', value: restVal });
    }
  }
  return top;
}
