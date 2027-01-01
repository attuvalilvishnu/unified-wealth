import { hasMarketPrice } from '@/lib/portfolio/planAccounts';
import { ANALYSE_RANGES } from '@/lib/market/analyseMetrics';

/** The most securities the compare page shows at once. */
export const MAX_COMPARE = 5;
const SYMBOL = /^[A-Z0-9][A-Z0-9.-]{0,14}$/;

/** Whether a holding can be compared: it has a market price (a group plan's fund has none). */
export const canCompare = (ticker) => Boolean(ticker) && hasMarketPrice(ticker);

/**
 * Plan → Securities with these securities picked, such as /plan?tab=securities&compare=VFV.TO,VOO.
 * `hidden`: those of them shown faded, out of the chart and the table (&hide=VOO), as they were
 * hidden in the summary the link came from. `period` and `mode` carry the summary's period (&period=1D)
 * and its $10k growth view (&view=growth), so the compare page opens as it was left.
 */
export function compareHref(tickers = [], hidden = [], { period = null, mode = null } = {}) {
  const list = [
    ...new Set(
      tickers.map((t) =>
        String(t || '')
          .trim()
          .toUpperCase(),
      ),
    ),
  ]
    .filter((t) => SYMBOL.test(t) && canCompare(t))
    .slice(0, MAX_COMPARE);
  const off = parseCompare(hidden.join(',')).filter((t) => list.includes(t));
  // Two at least stay shown
  const hide = list.length - off.length >= 2 ? off : [];
  let href = `/plan?tab=securities&compare=${list.map(encodeURIComponent).join(',')}`;
  if (hide.length) href += `&hide=${hide.map(encodeURIComponent).join(',')}`;
  const shownPeriod = parsePeriod(period);
  // 1Y is where the compare page opens anyway
  if (shownPeriod && shownPeriod !== '1Y') href += `&period=${shownPeriod}`;
  if (parseMode(mode) === 'growth') href += '&view=growth';
  return href;
}

/** A compare link's period (1D, 1M … MAX), or null when it names none the page has. */
export function parsePeriod(value) {
  const v = String(value || '')
    .trim()
    .toUpperCase();
  return ANALYSE_RANGES.some((r) => r.value === v) ? v : null;
}

/** A compare link's view: 'growth' ($10k growth) or 'pct' (% return, the default). */
export function parseMode(value) {
  return String(value || '').trim().toLowerCase() === 'growth' ? 'growth' : 'pct';
}

/** The securities named in a compare link, cleaned, at most five; empty when there are none. */
export function parseCompare(value) {
  return [
    ...new Set(
      String(value || '')
        .split(',')
        .map((t) => t.trim().toUpperCase())
        .filter((t) => SYMBOL.test(t) && canCompare(t)),
    ),
  ].slice(0, MAX_COMPARE);
}
