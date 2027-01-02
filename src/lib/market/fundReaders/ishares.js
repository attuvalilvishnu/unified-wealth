import { fetchText, isoDateOf, mixBy, numberOf, parseCsv, tidyName, tidyParagraph } from './shared';

/**
 * iShares: the fund's page (fees, distribution frequency, number of holdings, inception) and its
 * holdings file (what it holds, each holding's country and sector). Canadian listings are on
 * blackrock.com/ca, US ones on ishares.com. The page address is kept on the fund's row; the
 * file's address is read from the page.
 */

const SITE = 'https://www.blackrock.com';
const US_SITE = 'https://www.ishares.com';
const isCanadian = (symbol) => /\.(TO|NE)$/i.test(String(symbol));

/** The page's text without its markup, to read the labelled figures from. */
function pageText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<button[\s\S]*?<\/button>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ');
}

/** The labelled figures on the fund's page. */
export function readISharesPage(html, baseUrl = SITE) {
  const text = pageText(html);
  const pct = (label) => {
    const m = new RegExp(`${label}\\s+(?:as of [A-Z][a-z]{2} \\d{1,2}, \\d{4}\\s+)?(\\d+(?:\\.\\d+)?)%`).exec(text);
    return m ? Number(m[1]) : null;
  };
  const frequency = /Distribution Frequency\s+(Monthly|Quarterly|Semi-Annual|Annual|Annually)/.exec(text)?.[1] || null;
  // Canada: "Number of Holdings as of <date> 8,102"; US: "Number of Holdings 2,422 as of <date>"
  const DATE = '[A-Z][a-z]{2} \\d{1,2}, \\d{4}';
  const holdings =
    new RegExp(`Number of Holdings\\s+as of ${DATE}\\s+([\\d,]+)`).exec(text) ||
    new RegExp(`Number of Holdings\\s+([\\d,]+)\\s+as of ${DATE}`).exec(text);
  const underlying = new RegExp(`Number of Underlying Holdings\\s+as of ${DATE}\\s+([\\d,]+)`).exec(text);
  const inception = new RegExp(`(?:Inception Date|Fund Inception)\\s+(${DATE})`).exec(text)?.[1] || null;
  const csv =
    (/href="([^"]*fileType=csv[^"]*)"/.exec(html) || /href="([^"]*latest-holdings\.csv[^"]*)"/.exec(html))?.[1]?.replace(
      /&amp;/g,
      '&'
    ) || null;
  // A US fund's "Expense Ratio" is what Canada calls the MER
  const expense = /Expense Ratio:?\s+(?:Fees as stated in the prospectus\s+)?(\d+(?:\.\d+)?)%/.exec(text);
  return {
    managementFeePct: pct('Management Fee'),
    merPct: pct('Management Expense Ratio \\(MER\\)') ?? (expense ? Number(expense[1]) : null),
    dividendFrequency: frequency === 'Semi-Annual' ? 'Twice a year' : frequency === 'Annually' ? 'Annual' : frequency,
    holdingsCount: holdings ? numberOf(holdings[1]) : null,
    underlyingHoldingsCount: underlying ? numberOf(underlying[1]) : null,
    inceptionDate: isoDateOf(inception),
    holdingsFile: csv ? new URL(csv, baseUrl).toString() : null,
    // The "Investment objective" paragraph (Canadian pages)
    description: tidyParagraph(/<div class="fund_objective[^"]*">([\s\S]*?)<\/div>/.exec(html)?.[1]),
  };
}

/**
 * The holdings file: blocks, each starting "Fund Holdings as of,<date>" then a header row. The
 * first block is what the fund holds directly; a second one (a fund of funds) every stock under it.
 */
export function readISharesHoldings(csvText) {
  const blocks = [];
  let current = null;
  for (const cells of parseCsv(csvText)) {
    if (/^Fund Holdings as of$/i.test(cells[0] || '')) {
      current = { asOf: isoDateOf(cells[1]), header: null, rows: [] };
      blocks.push(current);
    } else if (current && !current.header && cells.includes('Weight (%)')) {
      current.header = cells;
    } else if (current?.header && cells.length >= current.header.length - 2 && cells[0]) {
      const at = (name) => cells[current.header.indexOf(name)];
      current.rows.push({
        ticker: at('Ticker'),
        name: tidyName(at('Name')),
        sector: at('Sector'),
        assetClass: at('Asset Class'),
        weightPct: numberOf(at('Weight (%)')),
        location: at('Location'),
        exchange: at('Exchange'),
      });
    }
  }
  if (blocks.length === 0 || blocks[0].rows.length === 0) throw new Error('The holdings file had no holdings.');
  const isCash = (row) => /cash/i.test(row.assetClass || '') || /cash and\/or derivatives/i.test(row.sector || '');
  const direct = blocks[0].rows.filter((row) => !isCash(row));
  const lookThrough = (blocks[1]?.rows || blocks[0].rows).filter((row) => !isCash(row));
  const symbolOf = (row) => (/toronto/i.test(row.exchange || '') ? `${row.ticker}.TO` : row.ticker);
  return {
    asOf: blocks[0].asOf,
    // A fund of funds: the funds it holds, each with its weight
    underlyingEtfs: blocks.length > 1
      ? direct.map((row) => ({ symbol: symbolOf(row), name: row.name, region: null, weightPct: row.weightPct }))
      : null,
    topHoldings: [...lookThrough]
      .sort((a, b) => b.weightPct - a.weightPct)
      .slice(0, 10)
      .map((row) => ({ symbol: row.ticker, name: row.name, sector: row.sector, weightPct: row.weightPct })),
    countryAllocation: mixBy(lookThrough, (row) => row.location),
    sectorAllocation: mixBy(lookThrough, (row) => (row.sector && row.sector !== 'Other' ? row.sector : null)),
    directWeightSum: direct.reduce((sum, row) => sum + (row.weightPct || 0), 0),
  };
}

const PRODUCT_LIST = `${SITE}/ca/investors/en/products/product-list`;
const US_PRODUCT_LIST = `${US_SITE}/us/products/etf-investments`;

/** The fund's page address, from the iShares product list (Canada's or the US one): the row with its ticker. */
export function findISharesPage(listHtml, symbol) {
  const canadian = isCanadian(symbol);
  const ticker = String(symbol).replace(/\.(TO|NE)$/i, '').toUpperCase();
  const row = String(listHtml)
    .split('<tr')
    .find((cells) => new RegExp(`>\\s*${ticker.replace(/[.^$]/g, '\\$&')}\\s*<`).test(cells));
  const path = row && (canadian ? /\/ca\/investors\/en\/products\/\d+\/[a-z0-9-]+/ : /\/us\/products\/\d+\/[a-z0-9-]+/).exec(row)?.[0];
  return path ? `${canadian ? SITE : US_SITE}${path}` : null;
}

/** Reads one fund: { values, checks, sourceUrl, sourceDate, sourceLabel }. Throws a plain message. */
export async function readIShares(row, { fetchTextImpl = fetchText } = {}) {
  const canadian = isCanadian(row.symbol);
  const sourceUrl =
    row.source_url || findISharesPage(await fetchTextImpl(canadian ? PRODUCT_LIST : US_PRODUCT_LIST), row.symbol);
  if (!sourceUrl) throw new Error(`The fund is not on the iShares ${canadian ? 'Canada' : 'US'} product list.`);
  const page = readISharesPage(await fetchTextImpl(sourceUrl), new URL(sourceUrl).origin);
  if (!page.holdingsFile) throw new Error('The iShares page has no holdings file link.');
  const holdings = readISharesHoldings(await fetchTextImpl(page.holdingsFile));
  const values = {
    managementFeePct: page.managementFeePct,
    merPct: page.merPct,
    dividendFrequency: page.dividendFrequency,
    holdingsCountLabel: page.underlyingHoldingsCount
      ? `${page.underlyingHoldingsCount.toLocaleString('en-CA')} (via ${page.holdingsCount} ETFs)`
      : page.holdingsCount
        ? page.holdingsCount.toLocaleString('en-CA')
        : null,
    inceptionYear: page.inceptionDate ? Number(page.inceptionDate.slice(0, 4)) : null,
    underlyingEtfs: holdings.underlyingEtfs,
    topHoldings: holdings.topHoldings,
    geographicAllocation: holdings.countryAllocation,
    sectorAllocation: holdings.sectorAllocation,
    description: page.description,
  };
  return {
    values,
    checks: { weightSum: holdings.directWeightSum },
    sourceUrl,
    sourceDate: holdings.asOf,
    sourceLabel: 'iShares fund page and holdings file',
  };
}
