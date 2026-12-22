import { cacheLife } from 'next/cache';
import { loadWealthsimpleRates } from './wealthsimpleRates';

/**
 * The published rates, kept for a day once read, so opening the app does not wait on
 * Wealthsimple's pages. The built-in rates are kept for an hour only, then tried again.
 */
export async function loadCachedWealthsimpleRates() {
  'use cache';
  const rates = await loadWealthsimpleRates();
  cacheLife(rates.live ? 'days' : 'hours');
  return rates;
}
