/**
 * What a fund or stock page is missing: the basics a member looks for. Plain checks on what the
 * page has (the fund list and Yahoo together); an empty list when nothing is missing.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export const DETAIL_LABELS = ['Fees', 'Dividend yield', 'Fund size', 'Holdings', 'Sector', 'Description'];

const has = (value) => value !== null && value !== undefined && value !== '';

function paidWithinYear(dividends, now) {
  return (Array.isArray(dividends) ? dividends : []).some((d) => {
    const t = Date.parse(`${d?.date}T00:00:00Z`);
    return Number.isFinite(t) && t > now - 365 * DAY_MS && t <= now && Number(d.amount) > 0;
  });
}

/**
 * @param {object} options
 * @param {'ETF'|'Equity'|string} options.assetType
 * @param {object} options.profile the page's merged profile
 * @param {object[]} options.dividends payments per share, [{ date, amount }]
 * @returns {string[]} labels from DETAIL_LABELS
 */
export function missingDetails({ assetType, profile = {}, dividends = [], now = Date.now() }) {
  const p = profile || {};
  const yieldKnown = Number(p.dividendYieldPct) > 0;
  if (assetType === 'ETF') {
    return [
      !has(p.merPct) && !has(p.managementFeePct) && 'Fees',
      // Only a fund that pays: one that doesn't has no yield to miss
      paidWithinYear(dividends, now) && !yieldKnown && 'Dividend yield',
      !has(p.aumLabel) && 'Fund size',
      !(p.underlyingEtfs?.length > 0) && !(p.topHoldings?.length > 0) && 'Holdings',
    ].filter(Boolean);
  }
  if (assetType === 'Equity') {
    return [
      paidWithinYear(dividends, now) && !yieldKnown && 'Dividend yield',
      !has(p.sector) && 'Sector',
      !has(p.description) && 'Description',
    ].filter(Boolean);
  }
  // Crypto, cash and mutual funds: not checked
  return [];
}
