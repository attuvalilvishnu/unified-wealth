import { profileFor } from '@/lib/market/profileFor';
import { formatSymbol } from '@/utils/format';

function fallbackSectorBucket(holding, profile) {
  const assetRaw = String(holding?.assetType || profile?.type || '').toLowerCase();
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

// A fund's own "Other Sectors" is the same leftover as ours: one "Other" row, not two.
const OTHER = 'Other';
const sectorName = (name) => (/^other sectors?$/i.test(String(name).trim()) ? OTHER : name);

/**
 * Computes look-through sector exposure across a list of portfolio holdings using each
 * security's marketValueDisplay and its sectors from live sources (`profiles`, by symbol, see
 * fundProfiles: a fund's sector mix; a stock's one sector). Without them, a holding is Other.
 *
 * Each row also lists what it is made of (`parts`: each holding's share of that sector, biggest
 * first). "Other" says why each part is there (`why`: 'sector' for a fund's own other sectors,
 * 'unlisted' for the part of a fund its sector data does not cover, 'unknown' for a holding with
 * no sector data) and lists the smaller sectors folded into it (`folded`).
 *
 * @param {Array} holdings
 * @param {Object} [profiles] by symbol, from useFundProfiles or getFundProfiles
 * @returns {Array<{ label: string, value: number, parts: Array, folded?: Array }>}
 */
export function computePortfolioSectorBreakdown(holdings = [], profiles = {}) {
  if (!Array.isArray(holdings) || holdings.length === 0) return [];

  const totals = new Map();
  const addWeight = (label, value, holding, why = null) => {
    if (!label || !Number.isFinite(value) || value <= 0) return;
    const row = totals.get(label) || { value: 0, parts: new Map() };
    row.value += value;
    const ticker = String(holding?.ticker || '').trim();
    const key = `${ticker || holding?.securityName || holding?.name || 'Holding'}|${why || ''}`;
    const prev = row.parts.get(key);
    row.parts.set(key, {
      key,
      kind: 'holding',
      label: ticker ? formatSymbol(ticker) : holding?.securityName || 'Holding',
      ticker: ticker || null,
      sub: holding?.securityName || holding?.name || null,
      assetType: holding?.assetType || null,
      why,
      value: (prev?.value || 0) + value,
    });
    totals.set(label, row);
  };

  for (const h of holdings) {
    const mv = Number(h?.marketValueDisplay ?? h?.marketValue ?? 0);
    if (!Number.isFinite(mv) || mv <= 0) continue;

    const ticker = String(h?.ticker || '').trim();
    const profile = ticker ? profileFor(profiles, ticker) : null;
    const listed = Array.isArray(profile?.sectorAllocation)
      ? profile.sectorAllocation.filter((s) => Number(s?.weightPct) > 0)
      : [];
    // A stock is all in its one sector
    const sectors =
      listed.length > 0 ? listed : profile?.type === 'Stock' && profile.sector ? [{ name: profile.sector, weightPct: 100 }] : [];

    if (sectors.length > 0) {
      const weightSum = sectors.reduce((sum, s) => sum + Number(s.weightPct || 0), 0);
      if (weightSum > 0) {
        const scale = weightSum > 100 ? 100 / weightSum : 1;
        let allocated = 0;
        for (const sec of sectors) {
          const share = (Number(sec.weightPct) * scale) / 100;
          const part = mv * share;
          allocated += part;
          const name = sectorName(sec.name);
          addWeight(name, part, h, name === OTHER ? 'sector' : null);
        }
        if (weightSum < 99 && mv - allocated > 0.01) {
          addWeight(OTHER, mv - allocated, h, 'unlisted');
        }
        continue;
      }
    }

    const bucket = fallbackSectorBucket(h, profile);
    addWeight(bucket, mv, h, bucket === OTHER ? 'unknown' : null);
  }

  const toRow = ([label, row]) => ({
    label,
    value: row.value,
    parts: Array.from(row.parts.values()).sort((a, b) => b.value - a.value),
  });
  const sorted = Array.from(totals.entries())
    .map(toRow)
    .filter((item) => item.value > 0)
    .sort((a, b) => b.value - a.value);

  if (sorted.length <= 8) return sorted;

  // Past the eighth row, the smaller sectors go into "Other", listed there
  const top = sorted.slice(0, 8);
  const rest = sorted.slice(8);
  const restVal = rest.reduce((sum, item) => sum + item.value, 0);
  if (restVal > 0) {
    // A small "Other" of its own is folded in as itself, not listed as a sector inside "Other"
    const smallOther = rest.find((item) => item.label === OTHER);
    const folded = rest
      .filter((item) => item !== smallOther)
      .map((item) => ({ label: item.label, value: item.value, parts: item.parts }));
    const otherIdx = top.findIndex((item) => item.label === OTHER);
    const other =
      otherIdx >= 0 ? top[otherIdx] : { label: OTHER, value: 0, parts: smallOther?.parts || [] };
    const merged = {
      ...other,
      value: other.value + restVal,
      folded: [...(other.folded || []), ...folded],
    };
    if (otherIdx >= 0) top[otherIdx] = merged;
    else top.push(merged);
  }
  return top;
}
