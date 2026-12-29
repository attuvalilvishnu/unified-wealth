/**
 * The stocks two or more funds both hold, from their full lists: matched by ticker (the page a
 * stock opens, else its ticker), else by its name made plain.
 */

const plain = (name) =>
  String(name || '')
    .toUpperCase()
    .replace(/['’]/g, '')
    .replace(/[^A-Z0-9& ]+/g, ' ')
    .replace(/\b(INC|CORP|CORPORATION|CO|LTD|PLC|THE|CLASS [A-Z])\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The key a holding is matched by, or null for cash and the like. */
export function holdingKey(row) {
  if (/cash/i.test(row?.sector || '') || /\bCASH\b/i.test(row?.name || '')) return null;
  const ticker = String(row?.link || row?.symbol || '').toUpperCase();
  if (ticker && !['CAD', 'USD', '-'].includes(ticker)) return `T:${ticker}`;
  const name = plain(row?.name);
  return name ? `N:${name}` : null;
}

/**
 * @param {{ symbol: string, holdings: object[] }[]} funds each fund with its full list
 * @returns {{ rows: { key, symbol, link, name, sector, weights: Record<string, number>, shared: number }[],
 *   overlapPct: number }} the stocks every fund holds, biggest shared weight first; `shared` is
 *   the smaller of the funds' weights, and `overlapPct` adds those up: how much of the funds is
 *   the same stocks.
 */
export function commonHoldings(funds) {
  if (funds.length < 2) return { rows: [], overlapPct: 0 };
  const maps = funds.map((fund) => {
    const map = new Map();
    for (const row of fund.holdings || []) {
      const key = holdingKey(row);
      if (!key) continue;
      const prev = map.get(key);
      if (prev) prev.weightPct += row.weightPct;
      else map.set(key, { ...row });
    }
    return map;
  });
  const rows = [];
  for (const [key, first] of maps[0]) {
    if (!maps.every((map) => map.has(key))) continue;
    const weights = Object.fromEntries(
      funds.map((fund, i) => [fund.symbol, maps[i].get(key).weightPct]),
    );
    const withTicker = maps.map((map) => map.get(key)).find((row) => row.symbol) || first;
    const withSector = maps.map((map) => map.get(key)).find((row) => row.sector) || first;
    rows.push({
      key,
      symbol: withTicker.symbol || null,
      link: maps.map((map) => map.get(key)).find((row) => row.link)?.link || null,
      name: first.name,
      sector: withSector.sector || null,
      weights,
      shared: Math.min(...Object.values(weights)),
    });
  }
  rows.sort((a, b) => b.shared - a.shared);
  return { rows, overlapPct: rows.reduce((sum, row) => sum + row.shared, 0) };
}

// A ticker as a bare code: SHOP.TO, SHOP-TO and SHOP all give SHOP; BRK.B and BRK-B give BRKB
const code = (symbol) =>
  String(symbol || '')
    .toUpperCase()
    .replace(/[.-](TO|V|NE|CN)$/, '')
    .replace(/[^A-Z0-9]/g, '');

/**
 * Where a full-list row is among the `shown` ones (the page's own top rows, from newer data):
 * its index there, or -1. The same stock when its ticker or its plain name matches.
 */
export function shownIndex(row, shown) {
  if (!shown?.length) return -1;
  const keys = [code(row.link), code(row.symbol)].filter(Boolean);
  const name = plain(row.name);
  return shown.findIndex(
    (top) =>
      (code(top.symbol) && keys.includes(code(top.symbol))) || (name && plain(top.name) === name),
  );
}

/** The rows of a full list that are not among the `shown` ones. */
export function withoutShown(rows, shown) {
  if (!shown?.length) return rows;
  return rows.filter((row) => shownIndex(row, shown) === -1);
}
