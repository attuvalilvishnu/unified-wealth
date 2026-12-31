import { hasMarketPrice } from '@/lib/portfolio/planAccounts';

/** The most securities the compare page shows at once. */
export const MAX_COMPARE = 5;
const SYMBOL = /^[A-Z0-9][A-Z0-9.-]{0,14}$/;

/** Whether a holding can be compared: it has a market price (a group plan's fund has none). */
export const canCompare = (ticker) => Boolean(ticker) && hasMarketPrice(ticker);

/** Plan → Securities with these securities picked, such as /plan?tab=securities&compare=VFV.TO,VOO */
export function compareHref(tickers = []) {
  const list = [...new Set(tickers.map((t) => String(t || '').trim().toUpperCase()))]
    .filter((t) => SYMBOL.test(t) && canCompare(t))
    .slice(0, MAX_COMPARE);
  return `/plan?tab=securities&compare=${list.map(encodeURIComponent).join(',')}`;
}

/** The securities named in a compare link, cleaned, at most five; empty when there are none. */
export function parseCompare(value) {
  return [
    ...new Set(
      String(value || '')
        .split(',')
        .map((t) => t.trim().toUpperCase())
        .filter((t) => SYMBOL.test(t) && canCompare(t))
    ),
  ].slice(0, MAX_COMPARE);
}
