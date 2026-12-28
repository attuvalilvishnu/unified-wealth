// Mixes saved from Compare mixes, kept with the login (user_metadata.saved_mixes) so they are
// the same on every device, and offered to My plan as an expected return.

export const MAX_SAVED_MIXES = 20;
export const MAX_MIX_NAME = 24;
const MAX_ROWS = 30;

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const numberIn = (v, min, max) => {
  const n = Number(v);
  return v !== null && v !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
};
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * One saved mix with only what can be kept, or null when it doesn't read:
 * { id, name, rows: [{ symbol, weight }], returnPct, yieldPct, months, from, to, account }.
 * returnPct is what the mix made a year over its months (dividends in, in CAD); yieldPct what it
 * pays a year at today's prices. Both in percent, to one decimal.
 */
export function cleanSavedMix(mix) {
  if (!mix || typeof mix !== 'object' || Array.isArray(mix)) return null;
  const id = text(mix.id, 40);
  const name = text(mix.name, MAX_MIX_NAME);
  if (!/^[a-z0-9-]+$/i.test(id) || !name) return null;
  const rows = (Array.isArray(mix.rows) ? mix.rows : [])
    .slice(0, MAX_ROWS)
    .map((r) => ({
      symbol: text(r?.symbol, 16).toUpperCase(),
      weight: numberIn(r?.weight, 0, 100),
    }))
    .filter((r) => /^[A-Z0-9.\-^=]+$/.test(r.symbol) && r.weight !== null && r.weight > 0);
  const total = rows.reduce((sum, r) => sum + r.weight, 0);
  if (rows.length === 0 || Math.abs(total - 100) > 0.5) return null;
  const returnPct = numberIn(mix.returnPct, -50, 100);
  const months = numberIn(mix.months, 1, 1200);
  if (returnPct === null || months === null) return null;
  const one = (n) => Math.round(n * 10) / 10;
  return {
    id,
    name,
    rows,
    returnPct: one(returnPct),
    yieldPct: one(numberIn(mix.yieldPct, 0, 30) ?? 0),
    months: Math.round(months),
    from: MONTH.test(mix.from) ? mix.from : null,
    to: MONTH.test(mix.to) ? mix.to : null,
    account: text(mix.account, 12) || null,
  };
}

/** The saved mixes as stored: each checked, no repeated ids, at most MAX_SAVED_MIXES. */
export function readSavedMixList(list) {
  const out = [];
  for (const mix of Array.isArray(list) ? list : []) {
    const clean = cleanSavedMix(mix);
    if (clean && !out.some((m) => m.id === clean.id)) out.push(clean);
  }
  return out.slice(-MAX_SAVED_MIXES);
}

/**
 * The list after saving `mix` (one with the same id or the same name is replaced, in its
 * place) or, with `removeId`, taking that one out. Null when the mix doesn't read.
 */
export function withSavedMix(list, { mix = null, removeId = null } = {}) {
  const current = readSavedMixList(list);
  if (removeId) return current.filter((m) => m.id !== removeId);
  const clean = cleanSavedMix(mix);
  if (!clean) return null;
  const same = (m) => m.id === clean.id || m.name.toLowerCase() === clean.name.toLowerCase();
  const at = current.findIndex(same);
  if (at >= 0) {
    const next = current.filter((m, i) => i === at || !same(m));
    next[next.indexOf(current[at])] = clean;
    return next;
  }
  return [...current, clean].slice(-MAX_SAVED_MIXES);
}

/** A new id for a saved mix. */
export function newMixId() {
  return `mix-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** "5 years 3 months" */
export function historySpan(months) {
  const y = Math.floor(months / 12);
  const m = months % 12;
  const part = (n, word) => (n ? `${n} ${word}${n === 1 ? '' : 's'}` : '');
  return [part(y, 'year'), part(m, 'month')].filter(Boolean).join(' ') || '0 months';
}
