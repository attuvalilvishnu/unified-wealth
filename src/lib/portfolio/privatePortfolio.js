import { cacheLife } from 'next/cache';
import { readAuthenticatedContext } from '@/lib/supabase/server';
import { readUserSetting } from '@/lib/supabase/userSettings';
import { loadPortalPortfolioData, startPortalPortfolioLoad } from './repository';

// Kept in the member's browser only, never on the server. Five minutes or more lets the menu
// links load a page's data in the background, so the page is ready when it is opened. Syncing
// and saving refresh it straight away.
const LIFETIME = 'minutes';

/** The member's portfolio for one page (options as for loadPortalPortfolioData). */
export async function loadPrivatePortfolio(options) {
  'use cache: private';
  cacheLife(LIFETIME);
  return loadPortalPortfolioData(await readAuthenticatedContext(), options);
}

/** The quick part: accounts, holdings and the other short tables, without transactions. */
export async function loadPrivatePortfolioCore(options) {
  'use cache: private';
  cacheLife(LIFETIME);
  const ctx = await readAuthenticatedContext();
  return startPortalPortfolioLoad(ctx, { ...options, transactions: false }).core;
}

/** The Tax page's saved drafts, for what the other pages take from them (spousal RRSPs). */
export async function loadPrivateTaxDrafts() {
  'use cache: private';
  cacheLife(LIFETIME);
  return (await readUserSetting(await readAuthenticatedContext(), 'tax_drafts')) || null;
}

/** The transaction history on its own, for a page that shows before it is in. */
export async function loadPrivateTransactions() {
  'use cache: private';
  cacheLife(LIFETIME);
  const ctx = await readAuthenticatedContext();
  return startPortalPortfolioLoad(ctx, { snapshots: false, contributionEntries: false })
    .transactions;
}
