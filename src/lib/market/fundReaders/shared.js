/**
 * What the fund readers share: fetching a fund company's page or file, reading CSV, and turning
 * holdings into the mixes a fund page shows.
 */

const TIMEOUT_MS = 20000;

/** A page or file as text. Throws a plain message naming what failed. */
export async function fetchText(url, { fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; UnifiedWealth fund reader)', Accept: '*/*' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`The fund company's site answered ${res.status}.`);
    return await res.text();
  } catch (err) {
    if (err.name === 'AbortError') throw new Error("The fund company's site did not answer in time.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** A file's bytes (a PDF). Throws a plain message naming what failed. */
export async function fetchBytes(url, { fetchImpl = fetch } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; UnifiedWealth fund reader)', Accept: '*/*' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`The fund company's site answered ${res.status}.`);
    return new Uint8Array(await res.arrayBuffer());
  } catch (err) {
    if (err.name === 'AbortError') throw new Error("The fund company's site did not answer in time.");
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** A PDF's text, its pages one after another. */
export async function pdfText(bytes) {
  const { extractText, getDocumentProxy } = await import('unpdf');
  const { text } = await extractText(await getDocumentProxy(bytes), { mergePages: true });
  return text;
}

/** CSV text → rows of cells (quotes and commas inside quotes handled). */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const input = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows;
}

export const numberOf = (value) => {
  const n = Number(String(value ?? '').replace(/[,%$\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/** 'ISHARES CORE S&P TOTAL U.S. COM' → 'iShares Core S&P Total U.S. Com' */
export function tidyName(name) {
  const text = String(name || '').trim();
  if (!text || text !== text.toUpperCase()) return text;
  return text
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase())
    .replace(/\bIshares\b/g, 'iShares')
    .replace(/\b(Etf|Msci|Ftse|Tsx|Us|U\.s\.|S&p|Imi|Esg)\b/g, (m) => m.toUpperCase());
}

/**
 * Weights summed by a key, largest first: [{ name, weightPct }]. Beyond `top`, the rest is one
 * "Other" line.
 */
export function mixBy(rows, keyOf, { top = 8 } = {}) {
  const sums = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key || !(row.weightPct > 0)) continue;
    sums.set(key, (sums.get(key) || 0) + row.weightPct);
  }
  const sorted = [...sums.entries()].sort((a, b) => b[1] - a[1]);
  const shown = sorted.slice(0, top).map(([name, w]) => ({ name, weightPct: Number(w.toFixed(2)) }));
  const rest = sorted.slice(top).reduce((sum, [, w]) => sum + w, 0);
  if (rest > 0.005) shown.push({ name: 'Other', weightPct: Number(rest.toFixed(2)) });
  return shown;
}

const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

/** 'Dec 31, 2026' → '2026-12-31'; null when it can't be read. */
export function isoDateOf(text) {
  const m = /([A-Z][a-z]{2})[a-z]*\.? (\d{1,2}), (\d{4})/.exec(String(text || ''));
  if (!m || !MONTHS[m[1]]) return null;
  return `${m[3]}-${String(MONTHS[m[1]]).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

/** A paragraph read from a page or PDF, on one line: "Index , net" → "Index, net". Null when empty. */
export function tidyParagraph(text) {
  const line = String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/ ([,.;:])/g, '$1')
    .trim();
  return line || null;
}
