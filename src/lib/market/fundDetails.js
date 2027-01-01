import { sendPushToUser } from '@/lib/push/sendPush';
import { formatSymbol } from '@/utils/format';
import { readEvolve } from './fundReaders/evolve';
import { readIShares } from './fundReaders/ishares';

/**
 * Fund details Yahoo doesn't give, kept in the fund_details table (one row per fund) and filled
 * by the fund companies' readers: every two weeks, when a fund is added, or on the admin's
 * Refresh. Values the reader can't get stay as they were (entered by hand); a reader's values
 * replace them only after the safety checks.
 */

const TABLE = 'fund_details';
const COLUMNS =
  'symbol, data, status, issuer, source_url, source_label, source_date, missing, last_error, checked_at, updated_at, updated_by, asked_by, created_at';

export const READERS = { ishares: readIShares, evolve: readEvolve };

/**
 * The values only the table gives (Yahoo never does): without them a fund is only partly filled.
 * Holdings and sectors are left out: Yahoo gives them for most funds.
 */
const NEEDED = [
  ['Fees', (v) => Number.isFinite(v.merPct) || Number.isFinite(v.managementFeePct)],
  ['Countries', (v) => v.geographicAllocation?.length > 0],
];

/**
 * Which reader, from the fund company's name (Yahoo's or the fund list's) and the symbol: iShares
 * in Canada and the US, Evolve in Canada. Null: none.
 */
export function issuerKeyOf(name, symbol = '') {
  const text = String(name || '').toLowerCase();
  const canadian = /\.(TO|NE)$/i.test(String(symbol));
  if (/ishares|blackrock/.test(text)) return 'ishares';
  if (/evolve/.test(text) && canadian) return 'evolve';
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

const keep = (value) => value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0);

/** The values after a read: each one the reader got replaces the old; the rest stay. */
export function mergeValues(old = {}, fresh = {}) {
  const next = { ...old };
  for (const [key, value] of Object.entries(fresh)) if (keep(value)) next[key] = value;
  return next;
}

export function missingOf(values) {
  return NEEDED.filter(([, has]) => !has(values || {})).map(([label]) => label);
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
export async function refreshFund(admin, row, { now = new Date(), readers = READERS, issuerName = null, send = sendPushToUser } = {}) {
  // The company name given now, else the one saved with the fund's values (typed-in funds have one)
  const issuer = row.issuer || issuerKeyOf(issuerName || row.data?.issuer, row.symbol);
  const base = { ...row, issuer, checked_at: now.toISOString() };
  const reader = readers[issuer];
  if (!reader) {
    const next = { ...base, status: 'no_reader', missing: missingOf(row.data), last_error: 'No reader for this fund company yet.' };
    await save(admin, next);
    return next;
  }
  try {
    const result = await reader(row);
    const problem = failedCheck(result);
    if (problem) throw new Error(problem);
    const data = mergeValues(row.data, result.values);
    const missing = missingOf(data);
    const next = {
      ...base,
      data,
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
    const next = { ...base, status: 'failed', missing: missingOf(row.data), last_error: String(err?.message || err).slice(0, 300) };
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
  return row.status === 'no_reader' && Object.keys(row.data || {}).length === 0;
}

/**
 * Every fund, one after another (`autoOnly`: only the funds a reader covers, the admin's Refresh
 * all; the schedule reads all, so a fund whose company gets a reader moves over by itself).
 * Returns the rows the admin needs to hear of.
 */
export async function refreshAll(admin, { now = new Date(), readers = READERS, autoOnly = false } = {}) {
  const problems = [];
  for (const row of await listFundDetails(admin)) {
    if (autoOnly && row.status === 'no_reader') continue;
    const next = await refreshFund(admin, row, { now, readers });
    if (needsAdmin(next)) problems.push(next);
  }
  return problems;
}
