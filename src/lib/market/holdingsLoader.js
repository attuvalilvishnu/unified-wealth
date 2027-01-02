// A fund's full holdings, loaded once per fund while the page is open (shared by every panel
// that shows them); a failed load is tried again next time.
const loads = new Map();

// Raised when what the list holds changes (links, sectors), so a browser's saved copy is not used
export const HOLDINGS_VERSION = 5;

export const holdingsUrl = (symbol) =>
  `/api/instruments/${encodeURIComponent(symbol)}/holdings?v=${HOLDINGS_VERSION}`;

export function loadHoldings(symbol) {
  if (!loads.has(symbol)) {
    loads.set(
      symbol,
      fetch(holdingsUrl(symbol))
        .then(async (res) => (res.ok ? res.json() : null))
        .catch(() => null)
        .then((data) => {
          if (!data) loads.delete(symbol);
          return data;
        }),
    );
  }
  return loads.get(symbol);
}

/** Forget what was loaded (for tests). */
export function clearHoldingsLoads() {
  loads.clear();
}
