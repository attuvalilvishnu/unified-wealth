import { fetchText, mixBy, numberOf, parseCsv, tidyName } from './shared';

/**
 * Evolve ETFs: the holdings file at evolveetfs.com/wp-content/uploads/holdings/<TICKER>.csv (what
 * the fund holds, each holding's country and sector). Evolve's fund pages refuse automated reads,
 * so fees and distribution frequency are not read here: they stay as entered by hand.
 */

export const evolveFileOf = (symbol) =>
  `https://evolveetfs.com/wp-content/uploads/holdings/${String(symbol).replace(/\.(TO|NE)$/i, '').toUpperCase()}.csv`;

/** 'VDY CN EQUITY' → 'VDY.TO', 'SCHD US EQUITY' → 'SCHD' */
function symbolOf(ticker) {
  const [code, country] = String(ticker || '').trim().split(/\s+/);
  if (!code) return null;
  return country === 'CN' ? `${code}.TO` : code;
}

export function readEvolveHoldings(csvText) {
  const [header, ...lines] = parseCsv(csvText);
  if (!header?.includes('PORTFOLIO_MWEIGHT')) throw new Error('The Evolve holdings file was not in the expected layout.');
  const at = (cells, name) => cells[header.indexOf(name)];
  const rows = lines
    .filter((cells) => cells.length >= header.length - 2 && at(cells, 'TICKER'))
    .map((cells) => {
      const fraction = numberOf(at(cells, 'PORTFOLIO_MWEIGHT'));
      return {
        symbol: symbolOf(at(cells, 'TICKER')),
        name: tidyName(at(cells, 'SECURITY_NAME')),
        sector: at(cells, 'GICS_SECTOR_NAME'),
        country: at(cells, 'COUNTRY'),
        weightPct: fraction === null ? null : Number((fraction * 100).toFixed(2)),
      };
    })
    .filter((row) => row.symbol && row.weightPct > 0 && !/cash/i.test(row.name));
  if (rows.length === 0) throw new Error('The Evolve holdings file had no holdings.');
  const fundOfFunds = rows.length <= 15 && rows.every((row) => /\bETF\b/i.test(row.name));
  return {
    underlyingEtfs: fundOfFunds
      ? rows.map((row) => ({ symbol: row.symbol, name: row.name, region: row.country, weightPct: row.weightPct }))
      : null,
    topHoldings: [...rows]
      .sort((a, b) => b.weightPct - a.weightPct)
      .slice(0, 10)
      .map((row) => ({ symbol: row.symbol, name: row.name, sector: fundOfFunds ? null : row.sector, weightPct: row.weightPct })),
    geographicAllocation: mixBy(rows, (row) => row.country),
    weightSum: rows.reduce((sum, row) => sum + row.weightPct, 0),
    count: rows.length,
  };
}

/** Reads one fund. Throws a plain message. */
export async function readEvolve(row, { fetchTextImpl = fetchText, today = new Date() } = {}) {
  const file = row.source_url || evolveFileOf(row.symbol);
  const holdings = readEvolveHoldings(await fetchTextImpl(file));
  return {
    values: {
      underlyingEtfs: holdings.underlyingEtfs,
      topHoldings: holdings.topHoldings,
      geographicAllocation: holdings.geographicAllocation,
      holdingsCountLabel: holdings.underlyingEtfs ? `${holdings.count} ETFs` : String(holdings.count),
    },
    checks: { weightSum: holdings.weightSum },
    // The file gives no date: the day it was read
    sourceDate: today.toISOString().slice(0, 10),
    sourceLabel: 'Evolve holdings file',
  };
}
