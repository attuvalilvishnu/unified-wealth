import { fetchBytes, fetchText, mixBy, numberOf, parseCsv, pdfText, tidyName, tidyParagraph } from './shared';

/**
 * Evolve ETFs: the holdings file at evolveetfs.com/wp-content/uploads/holdings/<TICKER>.csv (what
 * the fund holds, each holding's country and sector), the fund's page (its description and
 * distribution frequency) and the ETF Facts PDF linked from it (management fee, MER). The page and
 * the ETF Facts add to the holdings: if either can't be read, the holdings are still used.
 */

export const evolvePageOf = (symbol) =>
  `https://evolveetfs.com/product/${String(symbol).replace(/\.(TO|NE)$/i, '').toLowerCase()}/`;

const tickerOf = (symbol) => String(symbol).replace(/\.(TO|NE)$/i, '').toUpperCase();
const frequencyOf = (word) => (word === 'Semi-Annual' ? 'Twice a year' : word === 'Annually' ? 'Annual' : word || null);

/** The fund's page → { description, dividendFrequency, factsUrl } (the English ETF Facts). */
export function readEvolvePage(html, symbol) {
  const text = tidyParagraph(String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ')) || '';
  const ticker = tickerOf(symbol);
  const facts = new RegExp(`https?://[^"'\\s]+/ETF_Facts_${ticker}_EN\\.pdf`, 'i').exec(html)?.[0] || null;
  return {
    description: tidyParagraph(/Fund Description\s+(.+?)\s+Fund Details/.exec(text)?.[1]),
    dividendFrequency: frequencyOf(/Distribution Frequency\s+(Monthly|Quarterly|Semi-Annual|Annual|Annually)/.exec(text)?.[1]),
    factsUrl: facts,
  };
}

/** The ETF Facts text → { managementFeePct, merPct }. Throws if it isn't the fund's. */
export function readEvolveFacts(text, symbol) {
  const flat = tidyParagraph(text) || '';
  if (!new RegExp(`Ticker symbol: ${tickerOf(symbol)}\\b`).test(flat)) throw new Error("The Evolve ETF Facts isn't this fund's.");
  const fee = /annual management fee is (\d+(?:\.\d+)?)%/i.exec(flat);
  // A new fund has no MER yet: "The MER is not available because this ETF is new"
  const mer = /Management expense ratio \(MER\):?\s*(\d+(?:\.\d+)?)%/i.exec(flat);
  return { managementFeePct: fee ? Number(fee[1]) : null, merPct: mer ? Number(mer[1]) : null };
}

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
export async function readEvolve(row, { fetchTextImpl = fetchText, fetchBytesImpl = fetchBytes, today = new Date() } = {}) {
  const file = row.source_url || evolveFileOf(row.symbol);
  const holdings = readEvolveHoldings(await fetchTextImpl(file));
  // The page and its ETF Facts: extra values, never a reason to fail the read
  const page = await fetchTextImpl(evolvePageOf(row.symbol))
    .then((html) => readEvolvePage(html, row.symbol))
    .catch(() => null);
  const facts = page?.factsUrl
    ? await fetchBytesImpl(page.factsUrl)
        .then((bytes) => pdfText(bytes))
        .then((text) => readEvolveFacts(text, row.symbol))
        .catch(() => null)
    : null;
  const read = ['holdings file', page && 'fund page', facts && 'ETF Facts'].filter(Boolean);
  return {
    values: {
      underlyingEtfs: holdings.underlyingEtfs,
      topHoldings: holdings.topHoldings,
      geographicAllocation: holdings.geographicAllocation,
      holdingsCountLabel: holdings.underlyingEtfs ? `${holdings.count} ETFs` : String(holdings.count),
      description: page?.description ?? null,
      dividendFrequency: page?.dividendFrequency ?? null,
      managementFeePct: facts?.managementFeePct ?? null,
      merPct: facts?.merPct ?? null,
    },
    checks: { weightSum: holdings.weightSum },
    // The file gives no date: the day it was read
    sourceDate: today.toISOString().slice(0, 10),
    sourceLabel: `Evolve ${read.length > 1 ? `${read.slice(0, -1).join(', ')} and ${read.at(-1)}` : read[0]}`,
  };
}
