import { sendPushToUser } from '@/lib/push/sendPush';
import { formatSymbol } from '@/utils/format';
import { readEvolve } from './fundReaders/evolve';
import { readIShares } from './fundReaders/ishares';
import { dividendFrequency } from './dividendFrequency';
import { fetchInstrumentMarketData } from './instrumentMarketData';
import { readSecFund } from './fundReaders/sec';
import { readBmo } from './fundReaders/bmo';
import { readFollow } from './fundReaders/follow';
import { readGlobalX } from './fundReaders/globalx';
import { readVanguard } from './fundReaders/vanguard';

/**
 * Fund details Yahoo doesn't give, kept in the fund_details table (one row per fund) and filled
 * by the fund companies' readers: every two weeks, when a fund is added, or on the admin's
 * Refresh. Values the reader can't get stay as they were (entered by hand); a reader's values
 * replace them only after the safety checks.
 */

const TABLE = 'fund_details';
const COLUMNS =
  'symbol, data, status, issuer, source_url, source_label, source_date, missing, last_error, checked_at, updated_at, updated_by, asked_by, created_at';

export const READERS = {
  ishares: readIShares,
  evolve: readEvolve,
  bmo: readBmo,
  globalx: readGlobalX,
  vanguard: readVanguard,
  sec: readSecFund,
  // Tried when no other reader covers a fund: one that holds just one other fund
  follow: readFollow,
};

/**
 * The values only the table gives (Yahoo never does): without them a fund is only partly filled.
 * Holdings and sectors are left out: Yahoo gives them for most funds.
 */
const NEEDED = [
  ['Fees', (v, yahoo) => Number.isFinite(v.merPct) || Number.isFinite(v.managementFeePct) || yahoo.includes('merPct')],
  ['Countries', (v) => v.geographicAllocation?.length > 0],
];

/**
 * Which reader, from the fund company's name (Yahoo's or the fund list's) and the symbol: iShares
 * in Canada and the US; Evolve, BMO, Global X and Vanguard in Canada; the SEC for any other US fund. Null:
 * none (a fund holding just one other fund is then tried as a follower).
 */
export function issuerKeyOf(name, symbol = '') {
  const text = String(name || '').toLowerCase();
  const canadian = /\.(TO|NE)$/i.test(String(symbol));
  if (/ishares|blackrock/.test(text)) return 'ishares';
  if (/evolve/.test(text) && canadian) return 'evolve';
  if (/\bbmo\b/.test(text) && canadian) return 'bmo';
  if (/global x/.test(text) && canadian) return 'globalx';
  if (/vanguard/.test(text) && canadian) return 'vanguard';
  // Any other US fund: its SEC filings (a stock is turned away by the SEC's fund list)
  if (!canadian && symbol) return 'sec';
  return null;
}

/** A reader's result is used only if it looks right. Returns a reason, or null when it passes. */
export function failedCheck(result) {
  const v = result?.values || {};
  const sum = result?.checks?.weightSum;
  if (Number.isFinite(sum) && (sum < 85 || sum > 115)) return `Holdings add up to ${sum.toFixed(1)}%, not about 100%.`;
  for (const key of ['merPct', 'managementFeePct']) {
    if (v[key] !== null && v[key] !== undefined && !(v[key] >= 0 && v[key] <= 3)) return `${key} of ${v[key]}% is outside 0–3%.`;
  }
  return null;
}

/** Keys kept with a fund's values that aren't values shown on its page. */
const META = new Set(['issuer', 'secProspectus', 'secFees', 'autoFields', 'checkedOn']);

/**
 * The values the market data feed (Yahoo) gives a fund today, automatically, which the fund page
 * takes from it: a value entered by hand for one of these is dropped, so the page shows Yahoo's.
 * (Payout: the page works it out from the fund's dividends.)
 */
const YAHOO_GIVES = {
  merPct: (m) => Number.isFinite(m.fundamentals?.merPct),
  topHoldings: (m) => m.fundamentals?.topHoldings?.length > 0,
  sectorAllocation: (m) => m.fundamentals?.sectorAllocation?.length > 0,
  aumLabel: (m) => Boolean(m.fundamentals?.aumLabel),
  category: (m) => Boolean(m.fundamentals?.category),
  description: (m) => Boolean(m.fundamentals?.description),
  dividendFrequency: (m) => Boolean(dividendFrequency(m.dividends)),
};

/** What Yahoo gives the fund today: a list of keys. Empty when it can't be reached. */
export async function yahooFieldsOf(symbol, market = fetchInstrumentMarketData) {
  const data = await market(symbol).catch(() => null);
  if (!data) return [];
  return Object.keys(YAHOO_GIVES).filter((key) => YAHOO_GIVES[key](data));
}

/**
 * The values without those entered by hand that Yahoo now gives (`keepKeys`: the reader's own,
 * never dropped). Top holdings stay for a fund of funds: the page lists them beside its funds.
 * Nothing about Yahoo is kept: its values are live on the fund page (an old saved list goes).
 */
export function withoutYahooCopies(data = {}, yahooFields = [], keepKeys = []) {
  const next = { ...data };
  delete next.yahooFields;
  for (const key of yahooFields) {
    if (keepKeys.includes(key)) continue;
    if (key === 'topHoldings' && data.underlyingEtfs?.length) continue;
    delete next[key];
  }
  return next;
}

const keep = (value) => value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0);

/** The values after a read: each one the reader got replaces the old; the rest stay. */
export function mergeValues(old = {}, fresh = {}) {
  const next = { ...old };
  for (const [key, value] of Object.entries(fresh)) if (keep(value)) next[key] = value;
  return next;
}

/** `yahooFields`: what Yahoo gives the fund now, checked live (a fee from Yahoo is not missing). */
export function missingOf(values, yahooFields = []) {
  return NEEDED.filter(([, has]) => !has(values || {}, yahooFields)).map(([label]) => label);
}

export async function getFundDetails(admin, symbol) {
  const { data, error } = await admin.from(TABLE).select(COLUMNS).eq('symbol', symbol).maybeSingle();
  if (error) throw new Error('Could not read the fund details.');
  return data || null;
}

export async function listFundDetails(admin) {
  const { data, error } = await admin.from(TABLE).select(COLUMNS).order('symbol');
  if (error) throw new Error('Could not read the fund details.');
  return data || [];
}

/** Takes a fund off the table (the admin's Delete). A fund page still missing details adds it back. */
export async function removeFund(admin, symbol) {
  const { error } = await admin.from(TABLE).delete().eq('symbol', symbol);
  if (error) throw new Error('Could not delete the fund.');
}

async function save(admin, row) {
  const { error } = await admin.from(TABLE).upsert(row);
  if (error) throw new Error('Could not save the fund details.');
}

/** The values the admin can check and enter by hand (never one a reader fills). */
export const EDITABLE = ['managementFeePct', 'merPct', 'dividendFrequency', 'description', 'geographicAllocation'];
const PAYOUTS = ['Monthly', 'Quarterly', 'Twice a year', 'Annual'];

/** A value the admin entered, checked: the value to keep, null to clear it, or throws a plain message. */
function checkedValue(key, value) {
  if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) return null;
  if (key === 'managementFeePct' || key === 'merPct') {
    const n = Number(value);
    if (!(n >= 0 && n <= 3)) throw new Error('A fee must be between 0% and 3%.');
    return Number(n.toFixed(4));
  }
  if (key === 'dividendFrequency') {
    if (!PAYOUTS.includes(value)) throw new Error('Pick how often it pays.');
    return value;
  }
  if (key === 'description') {
    const text = String(value).replace(/\s+/g, ' ').trim();
    if (text.length > 1000) throw new Error('Keep the description under 1,000 characters.');
    return text;
  }
  // Countries: [{ name, weightPct }] adding up to about 100%
  const list = (Array.isArray(value) ? value : [])
    .map((item) => ({ name: String(item?.name || '').trim().slice(0, 60), weightPct: Number(item?.weightPct) }))
    .filter((item) => item.name && item.weightPct > 0);
  const sum = list.reduce((total, item) => total + item.weightPct, 0);
  if (list.length === 0 || list.length > 30 || sum < 85 || sum > 115) {
    throw new Error('Countries should add up to about 100%.');
  }
  return list;
}

/**
 * The admin's checked values for a fund (`values`: some of EDITABLE; an empty one clears it), kept
 * with the day they were checked. A value a reader fills can't be entered by hand: the next read
 * would replace it.
 */
export async function saveManualValues(admin, symbol, values = {}, { now = new Date(), by = null, market } = {}) {
  const row = await getFundDetails(admin, symbol);
  if (!row) throw new Error('That fund is not in the list.');
  const read = row.status === 'no_reader' ? [] : row.data?.autoFields || [];
  const data = { ...(row.data || {}) };
  for (const key of EDITABLE) {
    if (!(key in values)) continue;
    if (read.includes(key)) throw new Error('That value is read from the fund company automatically.');
    const value = checkedValue(key, values[key]);
    if (value === null) delete data[key];
    else data[key] = value;
  }
  const today = now.toISOString().slice(0, 10);
  data.checkedOn = today;
  const next = {
    ...row,
    data,
    missing: missingOf(data, await yahooFieldsOf(symbol, market)),
    updated_at: now.toISOString(),
    updated_by: by,
    // A fund no reader covers: its values are now the admin's, checked today
    ...(row.status === 'no_reader' ? { source_label: 'Checked by the admin', source_date: today } : {}),
  };
  await save(admin, next);
  return next;
}

/** Tells the members who asked that the fund's details are in, then forgets them. Never throws. */
async function tellAskers(row, send) {
  for (const userId of row.asked_by || []) {
    try {
      await send({
        userId,
        url: `/positions/${encodeURIComponent(row.symbol)}`,
        title: 'Fund details are in',
        body: `The details you asked for on ${formatSymbol(row.symbol)} are now on its page.`,
      });
    } catch (error) {
      console.error('[fund details notice]', error?.message);
    }
  }
}

/**
 * Reads one fund with its company's reader and saves the outcome. Never throws: the row says
 * what happened. `issuerName` (Yahoo's) picks the reader for a fund new to the table.
 */
export async function refreshFund(
  admin,
  row,
  { now = new Date(), readers = READERS, issuerName = null, send = sendPushToUser, market = fetchInstrumentMarketData } = {}
) {
  // Yahoo's data for the fund: what it gives automatically, and its name for the fund company
  const live = await market(row.symbol).catch(() => null);
  const yahooFields = live ? Object.keys(YAHOO_GIVES).filter((key) => YAHOO_GIVES[key](live)) : [];
  const yahooIssuer = live?.fundamentals?.issuer || null;
  // The company name given now, else the one saved with the fund's values, else Yahoo's (a fund
  // whose name doesn't say its company still finds its reader)
  const issuer =
    row.issuer || issuerKeyOf(issuerName || row.data?.issuer, row.symbol) || issuerKeyOf(yahooIssuer, row.symbol);
  // The company's name is kept with the fund, so a reader added for it later finds the fund
  const companyName = yahooIssuer || issuerName;
  const named = !row.data?.issuer && companyName ? { ...row.data, issuer: companyName } : row.data || {};
  const lastRead = row.status === 'no_reader' ? [] : named.autoFields || [];
  const data = withoutYahooCopies(named, yahooFields, lastRead);
  const getRow = (symbol) => getFundDetails(admin, symbol);
  // No reader for the company, a follower, or a fund new to the table: maybe it holds just one
  // other fund (or one stock), and follows it. A new fund is tried this way first, so one deleted
  // and added again is read the same way as before (VFV follows VOO, then adds its own page)
  let followed = null;
  const isNew = !row.issuer;
  if ((!readers[issuer] || issuer === 'follow' || isNew) && readers.follow) {
    followed = await readers.follow(row, { getRow }).catch((err) => ({ error: err }));
    // A new fund its company's reader covers isn't held back by a fund it can't follow
    if (isNew && followed?.error && readers[issuer] && issuer !== 'follow') followed = null;
  }
  // A follower whose fund company has a reader: that company's page adds what following doesn't
  // give (fees, payout, description). Following still gives the countries and the fund inside.
  const company = issuerKeyOf(named.issuer, row.symbol);
  if (followed && !followed.error && company && company !== 'sec' && readers[company]) {
    const own = await readers[company](row, { getRow }).catch(() => null);
    if (own && !failedCheck({ values: own.values })) {
      const extra = Object.fromEntries(Object.entries(own.values).filter(([key, value]) => keep(value) && !keep(followed.values[key])));
      if (Object.keys(extra).length > 0) {
        followed = { ...followed, values: { ...followed.values, ...extra }, sourceLabel: `${followed.sourceLabel}; and the ${own.sourceLabel}` };
      }
    }
  }
  const base = { ...row, data, issuer: followed ? 'follow' : issuer, checked_at: now.toISOString() };
  const reader = followed
    ? async () => {
        if (followed.error) throw followed.error;
        return followed;
      }
    : readers[issuer];
  if (!reader) {
    const next = { ...base, status: 'no_reader', missing: missingOf(data, yahooFields), last_error: 'No reader for this fund company yet.' };
    await save(admin, next);
    return next;
  }
  try {
    const result = await reader(row, { getRow });
    // A follower that no longer holds just one fund
    if (!result) throw new Error('It no longer holds just one other fund.');
    const problem = failedCheck(result);
    if (problem) throw new Error(problem);
    // Which values this read gave (the rest were entered by hand), for the Admin list
    const autoFields = Object.keys(result.values).filter((key) => keep(result.values[key]) && !META.has(key));
    const merged = withoutYahooCopies({ ...mergeValues(data, result.values), autoFields }, yahooFields, autoFields);
    const missing = missingOf(merged, yahooFields);
    const next = {
      ...base,
      data: merged,
      status: missing.length === 0 ? 'ok' : 'partial',
      missing,
      source_url: result.sourceUrl || row.source_url || null,
      source_label: result.sourceLabel,
      source_date: result.sourceDate,
      last_error: null,
      updated_at: now.toISOString(),
      updated_by: 'job',
    };
    const filled = next.status === 'ok' && next.asked_by?.length > 0;
    if (filled) next.asked_by = [];
    await save(admin, next);
    if (filled) await tellAskers(row, send);
    return next;
  } catch (err) {
    const next = { ...base, status: 'failed', missing: missingOf(data, yahooFields), last_error: String(err?.message || err).slice(0, 300) };
    await save(admin, next);
    return next;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Checked in the last day: a fund page's visits don't read the fund company's site again. */
const checkedToday = (row, now) => row?.checked_at && now - new Date(row.checked_at) < DAY_MS;

/**
 * Adds a fund (if new) and tries to fill it straight away. `askedBy`: a member who asked.
 * A fund already in the table is read again at most once a day this way, unless `force` (the
 * admin's Refresh); the schedule reads every fund every two weeks.
 */
export async function addFund(admin, symbol, { askedBy = null, issuerName = null, force = false, now = new Date(), readers = READERS } = {}) {
  const existing = await getFundDetails(admin, symbol);
  const asked = askedBy && !(existing?.asked_by || []).includes(askedBy) ? [askedBy] : [];
  const row = existing
    ? { ...existing, asked_by: [...(existing.asked_by || []), ...asked] }
    : { symbol, data: {}, status: 'waiting', missing: [], asked_by: asked, created_at: now.toISOString() };
  // A fund already filled is only updated by the schedule or Refresh, not on every ask
  if (existing && !force && (existing.status === 'ok' || checkedToday(existing, now))) {
    if (asked.length) await save(admin, row);
    return row;
  }
  return refreshFund(admin, row, { now, readers, issuerName });
}

/**
 * Whether the admin needs to hear of a row after a read: it failed or is partly filled, or no
 * reader covers it and it holds nothing yet. Funds without a reader whose values were entered by
 * hand are known and stay quiet.
 */
export function needsAdmin(row) {
  if (row.status === 'failed' || row.status === 'partial') return true;
  // The company's name and notes on where values come from are not values
  return row.status === 'no_reader' && Object.keys(row.data || {}).every((key) => META.has(key));
}

/**
 * Every fund, one after another (`autoOnly`: only the funds a reader covers, the admin's Refresh
 * all; the schedule reads all, so a fund whose company gets a reader moves over by itself).
 * Returns the rows the admin needs to hear of.
 */
export async function refreshAll(admin, { now = new Date(), readers = READERS, autoOnly = false } = {}) {
  const problems = [];
  // Followers last, so they copy the funds they follow as just read
  const rows = (await listFundDetails(admin)).sort((a, b) => (a.issuer === 'follow') - (b.issuer === 'follow'));
  for (const row of rows) {
    if (autoOnly && row.status === 'no_reader') continue;
    const next = await refreshFund(admin, row, { now, readers });
    if (needsAdmin(next)) problems.push(next);
  }
  return problems;
}
