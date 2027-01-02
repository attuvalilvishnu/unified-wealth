/**
 * A fund's full list of holdings, from the fund company's own published data, for "Show all" on
 * a holding's page (the market data feed gives only the top 10). Read on the server, on request.
 *
 * Sources:
 * - iShares Canada: the fund's holdings file (for a fund of funds it also lists every stock under
 *   the funds it holds, weighted as part of it).
 * - Vanguard Canada: its pages show only the top 10, so the full list comes from the data behind
 *   vanguard.ca's fund pages (not a published service: if it stops, the top 10 stay). US Vanguard
 *   funds come from the SEC like any other US fund.
 * - Any other US fund (Schwab, Invesco, iShares US...): its latest holdings report to the SEC
 *   (form N-PORT), which every US fund files. Quarterly, out about two months after its date.
 *   The SEC asks automated readers to give a contact address, so this one needs
 *   SEC_CONTACT_EMAIL; without it US funds keep the top 10.
 * Some fund companies (CI, Global X...) block automated reading, so their funds keep the top 10.
 */

import { countryName } from './regions';
import { xlsxRows } from './xlsxRows';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36';
const DAY = 24 * 60 * 60 * 1000;

// iShares Canada funds: their product number on blackrock.com/ca
const ISHARES_CA = {
  XEQT: { id: '309480', slug: 'ishares-core-equity-etf-portfolio' },
  XGRO: { id: '239447', slug: 'ishares-balanced-growth-coreportfoliotm-fund' },
  XBAL: { id: '239449', slug: 'ishares-balanced-income-coreportfoliotm-fund' },
  XIC: { id: '239837', slug: 'ishares-sptsx-capped-composite-index-etf' },
  XIU: { id: '239832', slug: 'ishares-sptsx-60-index-etf' },
  XUS: { id: '251422', slug: 'ishares-sp-500-index-etf' },
  XUU: { id: '272104', slug: 'ishares-core-sp-us-total-market-index-etf' },
  XEF: { id: '251421', slug: 'ishares-msci-eafe-imi-index-etf' },
  XEC: { id: '251423', slug: 'ishares-msci-emerging-markets-imi-index-etf' },
  XAW: { id: '272108', slug: 'ishares-core-sp-us-total-market-index-etf' },
  XQQU: { id: '332751', slug: 'ishares-nasdaq-100-index-etf' },
  XDV: { id: '239496', slug: 'ishares-canadian-select-dividend-index-etf' },
  XDIV: { id: '287823', slug: 'ishares-core-msci-canadian-quality-dividend-index-etf' },
};

// State Street SPDR funds: a daily holdings file each (SPY and DIA file no SEC holdings report)
const SPDR = new Set(['SPY', 'DIA', 'MDY', 'XLK', 'XLF', 'XLV', 'XLE', 'XLY', 'XLC', 'XLI', 'XLP']);

// Vanguard funds: their fund number on vanguard.ca (the fund page reader uses it)
const VANGUARD = {
  // Canada
  VFV: '9563',
  VSP: '9562',
  VDY: '9560',
  VCN: '9561',
  VCE: '9554',
  VUN: '9557',
  VUS: '9551',
  VEE: '9556',
  VIU: '9569',
  VI: '9558',
  VRE: '9559',
  VAB: '9552',
  VSB: '9553',
  VGG: '9566',
  VGH: '9564',
  VCNS: '9577',
  VBAL: '9578',
  VGRO: '9579',
  VEQT: '9692',
  VCIP: '9691',
  // US
  VOO: '0968',
  VTI: '0970',
  VXUS: '3369',
  VYM: '0923',
  VIG: '0920',
  BND: '0928',
  VNQ: '0986',
  VGT: '0958',
  VWO: '0964',
  VEA: '0936',
  VIGI: '4415',
};

/** Vanguard's fund numbers by ticker (the Vanguard Canada fund page reader finds a page by one). */
export const VANGUARD_FUNDS = VANGUARD;

// Canadian-listed Vanguard funds that hold Canadian stocks directly (their tickers are TSX ones)
const VANGUARD_CANADIAN_STOCKS = new Set(['VDY', 'VCN', 'VCE', 'VRE']);

/** The symbol of a holding's own page in the app, when it surely is that listing. */
function linkOf(symbol, market) {
  const sym = String(symbol || '')
    .trim()
    .toUpperCase();
  if (!sym || !/^[A-Z][A-Z0-9.]{0,9}$/.test(sym) || ['CAD', 'USD'].includes(sym)) return null;
  // A TSX class share (RCI.B) is RCI-B.TO
  if (market === 'CA') return `${sym.replace(/\./g, '-')}.TO`;
  if (market === 'US') return sym.replace(/\./g, '-'); // BRK.B is BRK-B
  return null;
}

// Yahoo's symbol ending for each exchange iShares names, checked against live quotes
const EXCHANGE_SUFFIX = [
  [/^(New York Stock Exchange|NASDAQ|Nyse Mkt|NYSE Arca|Cboe)/i, ''],
  [/^Toronto Stock Exchange/i, '.TO'],
  [/^Tokyo Stock Exchange/i, '.T'],
  [/^Hong Kong Exchanges/i, '.HK'],
  [/^Taiwan Stock Exchange/i, '.TW'],
  [/^Gretai Securities/i, '.TWO'],
  [/^Korea Exchange \(Stock Market\)/i, '.KS'],
  [/^Korea Exchange \(Kosdaq\)/i, '.KQ'],
  [/^Shanghai Stock Exchange/i, '.SS'],
  [/^Shenzhen Stock Exchange/i, '.SZ'],
  [/^National Stock Exchange Of India/i, '.NS'],
  [/^London Stock Exchange/i, '.L'],
  [/^Asx/i, '.AX'],
  [/^(Deutsche Boerse )?Xetra/i, '.DE'],
  [/Euronext Paris/i, '.PA'],
  [/^Euronext Amsterdam/i, '.AS'],
  [/Euronext Brussels/i, '.BR'],
  [/Euronext Lisbon/i, '.LS'],
  [/^SIX Swiss/i, '.SW'],
  [/^Tel Aviv/i, '.TA'],
  [/^Saudi Stock Exchange/i, '.SR'],
  [/^Borsa Italiana/i, '.MI'],
  [/^Bolsa De Madrid/i, '.MC'],
  [/^Nasdaq Omx Nordic$/i, '.ST'],
  [/^Omx Nordic Exchange Copenhagen/i, '.CO'],
  [/^Nasdaq Omx Helsinki/i, '.HE'],
  [/^Oslo Bors/i, '.OL'],
  [/^Singapore Exchange/i, '.SI'],
  [/^Johannesburg/i, '.JO'],
  [/^Stock Exchange Of Thailand/i, '.BK'],
  [/^Istanbul/i, '.IS'],
  [/^XBSP$/i, '.SA'],
  [/^Bolsa Mexicana/i, '.MX'],
  [/^Indonesia Stock Exchange/i, '.JK'],
  [/^Wiener Boerse/i, '.VI'],
  [/^Warsaw/i, '.WA'],
  [/^Athens/i, '.AT'],
  [/^Santiago/i, '.SN'],
  [/^New Zealand/i, '.NZ'],
  [/^Irish Stock Exchange/i, '.IR'],
  [/^Kuwait/i, '.KW'],
  [/^Qatar/i, '.QA'],
  [/^Dubai Financial/i, '.AE'],
  [/^Egyptian/i, '.CA'],
  [/^Prague/i, '.PR'],
  [/^Budapest/i, '.BD'],
];

/** The app page symbol of a stock from the exchange it trades on (null when unknown). */
export function exchangeLink(ticker, exchange) {
  let sym = String(ticker || '')
    .trim()
    .toUpperCase();
  const found = EXCHANGE_SUFFIX.find(([re]) => re.test(String(exchange || '').trim()));
  if (!sym || sym === '-' || !found) return null;
  const suffix = found[1];
  if (suffix === '' || suffix === '.TO') {
    return linkOf(sym.replace(/ /g, '.'), suffix === '' ? 'US' : 'CA');
  }
  if (suffix === '.BK') sym = sym.replace(/\.R$/, ''); // Thai foreign-board marker
  if (suffix === '.IS') sym = sym.replace(/\.E$/, '');
  if (suffix === '.L') sym = sym.replace(/\.$/, ''); // RR. is RR.L
  if (suffix === '.HK' && /^\d+$/.test(sym)) sym = sym.padStart(4, '0');
  sym = sym.replace(/[ .]/g, '-'); // class shares: NOVO B is NOVO-B.CO
  if (!/^[A-Z0-9][A-Z0-9-]{0,14}$/.test(sym)) return null;
  return `${sym}${suffix}`;
}

// Read results, kept a day: these lists change slowly and some files are large
const cache = new Map();
// Raised when how a list is read changes, so the server's saved copies are read again
const READ_VERSION = 4;

async function cached(name, load) {
  const key = `${READ_VERSION}:${name}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.value;
  const value = await load();
  if (value) cache.set(key, { at: Date.now(), value });
  return value;
}

/** The plain ticker: XEQT.TO, XEQT:CA or xeqt all give XEQT. */
export function bareTicker(symbol) {
  return String(symbol || '')
    .trim()
    .toUpperCase()
    .replace(/[.:-](TO|TSX|NE|CA|V|CN|U|US)$/, '')
    .replace(/\.U$/, '');
}

const isCanadian = (symbol) => /\.(TO|NE|V|CN)$|:CA$/i.test(String(symbol || ''));

/** Where a fund's full list can come from, or null. */
export function fullHoldingsSource(symbol) {
  const bare = bareTicker(symbol);
  if (ISHARES_CA[bare]) return 'ishares-ca';
  // Vanguard Canada: its full lists from the data behind vanguard.ca (US Vanguard funds: the SEC)
  if (isCanadianVanguard(bare) && (isCanadian(symbol) || !/\./.test(String(symbol)))) return 'vanguard-ca';
  if (SPDR.has(bare) && !isCanadian(symbol)) return 'ssga';
  if (!isCanadian(symbol) && process.env.SEC_CONTACT_EMAIL) return 'sec';
  return null;
}

// ---------------------------------------------------------------------------------------------
// CSV, with quoted cells

export function parseCsvLine(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      cells.push(cell);
      cell = '';
    } else cell += ch;
  }
  cells.push(cell);
  return cells;
}

const number = (text) => {
  const n = Number(String(text ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

const isoOf = (text) => {
  const d = new Date(`${text} UTC`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
};

/**
 * An iShares Canada holdings file: one or more tables, each after a "Fund Holdings as of" line.
 * The first is what the fund holds; a second, for a fund of funds, is every security under them.
 */
export function parseIsharesCsv(text) {
  const tables = [];
  let current = null;
  let asOf = null;
  for (const raw of String(text)
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const cells = parseCsvLine(line);
    if (/^Fund Holdings as of/i.test(cells[0])) {
      asOf = asOf || isoOf(cells[1]);
      current = null;
      continue;
    }
    if (cells[0] === 'Ticker' && cells.includes('Weight (%)')) {
      current = { columns: cells, rows: [] };
      tables.push(current);
      continue;
    }
    if (!current || cells.length < current.columns.length - 2) continue;
    const at = (name) => cells[current.columns.indexOf(name)];
    const weightPct = number(at('Weight (%)'));
    if (weightPct === null) continue;
    current.rows.push({
      symbol: at('Ticker') && at('Ticker') !== '-' ? at('Ticker') : null,
      link: at('Asset Class') === 'Equity' ? exchangeLink(at('Ticker'), at('Exchange')) : null,
      name: at('Name') || at('Ticker'),
      sector: at('Sector') && at('Sector') !== '-' ? at('Sector') : null,
      assetClass: at('Asset Class') || null,
      location: at('Location') || null,
      country: countryName(at('Location')),
      weightPct,
    });
  }
  return { asOf, tables: tables.map((t) => t.rows) };
}

async function readIsharesCa(bare) {
  const fund = ISHARES_CA[bare];
  const page = `https://www.blackrock.com/ca/investors/en/products/${fund.id}/${fund.slug}`;
  const file = `https://www.blackrock.com/ca/investors/en/products/${fund.id}/fund/1464253357814.ajax?fileType=csv&fileName=${bare}_holdings&dataType=fund`;
  const res = await fetch(file, { headers: { 'User-Agent': BROWSER_UA }, cache: 'no-store' });
  if (!res.ok) return null;
  const { asOf, tables } = parseIsharesCsv(await res.text());
  if (tables.length === 0) return null;
  const [direct, lookThrough] = tables;
  return {
    source: 'iShares',
    sourceUrl: page,
    asOf,
    holdings: lookThrough?.length ? lookThrough : direct,
    // A fund of funds: the funds it holds, as well as everything under them
    funds: lookThrough?.length ? direct : null,
  };
}

// ---------------------------------------------------------------------------------------------
// State Street (SPDR funds): a daily Excel file of holdings

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };

/**
 * A SPDR holdings file's rows (as xlsxRows gives them) as { asOf, holdings }: the rows under the
 * Name / Ticker / Weight heading, a cash or other line without a ticker left out.
 */
export function parseSsgaRows(rows) {
  let asOf = null;
  let head = -1;
  for (let i = 0; i < rows.length && head < 0; i += 1) {
    const row = rows[i];
    const date = /As of (\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(row.join(' '));
    if (date) {
      const month = MONTHS[date[2].toUpperCase()];
      if (month) asOf = `${date[3]}-${String(month).padStart(2, '0')}-${date[1].padStart(2, '0')}`;
    }
    if (row.includes('Ticker') && row.includes('Weight')) head = i;
  }
  if (head < 0) return { asOf, holdings: [] };
  const col = (name) => rows[head].indexOf(name);
  const [nameAt, tickerAt, weightAt] = [col('Name'), col('Ticker'), col('Weight')];
  const holdings = [];
  for (const row of rows.slice(head + 1)) {
    const ticker = row[tickerAt];
    const weightPct = Number(row[weightAt]);
    if (!ticker || ticker === '-' || !Number.isFinite(weightPct)) continue;
    holdings.push({
      symbol: ticker,
      link: linkOf(ticker, 'US'),
      name: plainName(row[nameAt] || ticker),
      sector: null,
      weightPct,
    });
  }
  holdings.sort((a, b) => b.weightPct - a.weightPct);
  return { asOf, holdings };
}

async function readSsga(bare) {
  const url = `https://www.ssga.com/library-content/products/fund-data/etfs/us/holdings-daily-us-en-${bare.toLowerCase()}.xlsx`;
  const res = await fetch(url, { headers: { 'User-Agent': BROWSER_UA }, cache: 'no-store' });
  if (!res.ok) return null;
  const { asOf, holdings } = parseSsgaRows(xlsxRows(new Uint8Array(await res.arrayBuffer())));
  if (holdings.length === 0) return null;
  return {
    source: 'State Street',
    sourceUrl: `https://www.ssga.com/us/en/intermediary/etfs/funds/${bare.toLowerCase()}`,
    asOf,
    holdings,
    funds: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Vanguard Canada (full lists only)

const isCanadianVanguard = (bare) => Boolean(VANGUARD[bare]?.startsWith('9'));

async function vanguardList(portId, market = null) {
  const query = `query { borHoldings(portIds: ["${portId}"]) { portId holdings(limit: 1500) { totalHoldings items { issuerName ticker marketValuePercentage vicsL1Name } } } }`;
  const res = await fetch('https://www.vanguard.ca/gpx/graphql', {
    method: 'POST',
    headers: {
      'User-Agent': BROWSER_UA,
      'content-type': 'application/json',
      'x-consumer-id': 'ca0',
    },
    body: JSON.stringify({ query }),
    cache: 'no-store',
  });
  if (!res.ok) return null;
  const data = await res.json();
  const fund = data?.data?.borHoldings?.[0]?.holdings;
  if (!fund?.items) return null;
  const rows = fund.items
    .map((item) => ({
      symbol: item.ticker || null,
      link: item.issuerName ? linkOf(item.ticker, market) : null,
      name: item.issuerName || item.ticker || 'Cash',
      sector: item.vicsL1Name || (item.issuerName ? null : 'Cash'),
      weightPct: Number(item.marketValuePercentage),
    }))
    .filter((row) => Number.isFinite(row.weightPct));
  // The same cash line can come several times: one line each
  const merged = new Map();
  for (const row of rows) {
    const key = `${row.symbol}|${row.name}`;
    const prev = merged.get(key);
    if (prev) prev.weightPct += row.weightPct;
    else merged.set(key, { ...row });
  }
  return {
    total: fund.totalHoldings ?? rows.length,
    // Vanguard stopped at its limit: more holdings than it gave
    capped: fund.items.length >= 1500 && (fund.totalHoldings ?? 0) > fund.items.length,
    rows: [...merged.values()],
  };
}

/**
 * One Vanguard Canada fund's full holdings, as a share of the fund, from the data behind
 * vanguard.ca's fund pages (the pages themselves show only the top 10). A holding that is itself
 * a fund is read through, two funds deep, its holdings weighted by its share: a Vanguard Canada
 * fund from the same data (VEQT holds VUN, VCN, VIU and VEE), a US fund from its SEC report (VUN
 * holds VTI). US Vanguard funds are never read from here: the SEC covers them.
 */
async function vanguardCanadaFund(bare, depth = 0) {
  const market = VANGUARD_CANADIAN_STOCKS.has(bare) ? 'CA' : null;
  const list = await vanguardList(VANGUARD[bare], market);
  if (!list || list.rows.length === 0) return null;
  const partial = list.capped ? [{ fund: bare, listed: list.rows.length, total: list.total }] : [];
  const direct = [...list.rows].sort((a, b) => b.weightPct - a.weightPct);
  const innerOf = (row) => {
    const inner = bareTicker(row.symbol);
    if (isCanadianVanguard(inner)) return 'vanguard';
    if (VANGUARD[inner] && process.env.SEC_CONTACT_EMAIL) return 'sec';
    return null;
  };
  const inner = depth < 2 ? direct.filter((row) => row.weightPct > 0.5 && innerOf(row)) : [];
  if (inner.length === 0) return { holdings: direct, funds: null, partial, secAsOf: null };

  const holdings = direct.filter((row) => !inner.includes(row));
  const partials = [...partial];
  let secAsOf = null;
  for (const fund of inner) {
    const innerBare = bareTicker(fund.symbol);
    let read = null;
    if (innerOf(fund) === 'vanguard') {
      read = await vanguardCanadaFund(innerBare, depth + 1).catch(() => null);
    } else {
      const sec = await readSec(innerBare).catch(() => null);
      if (sec?.holdings.length) {
        read = { holdings: sec.holdings, partial: [] };
        secAsOf = sec.asOf || secAsOf;
      }
    }
    if (!read) {
      holdings.push(fund);
      continue;
    }
    partials.push(...read.partial);
    secAsOf = read.secAsOf || secAsOf;
    for (const row of read.holdings) holdings.push({ ...row, weightPct: (row.weightPct * fund.weightPct) / 100 });
  }
  // The same stock reached through two funds: one line
  const merged = new Map();
  for (const row of holdings) {
    const key = row.link || row.symbol || row.name;
    const prev = merged.get(key);
    if (prev) prev.weightPct += row.weightPct;
    else merged.set(key, { ...row });
  }
  return { holdings: [...merged.values()].sort((a, b) => b.weightPct - a.weightPct), funds: direct, partial: partials, secAsOf };
}

async function readVanguardCanada(bare) {
  const read = await vanguardCanadaFund(bare);
  if (!read || read.holdings.length === 0) return null;
  return {
    source: read.secAsOf ? 'Vanguard, and the SEC filing (N-PORT) of the US fund it holds' : 'Vanguard',
    sourceUrl: 'https://www.vanguard.ca/en/product',
    asOf: null,
    holdings: read.holdings,
    funds: read.funds,
    // Funds only their biggest holdings could be read for
    partial: read.partial.length ? read.partial : null,
  };
}

// ---------------------------------------------------------------------------------------------
// SEC (US funds)

export const secHeaders = () => ({
  'User-Agent': `UnifiedWealth ${process.env.SEC_CONTACT_EMAIL}`,
  'Accept-Encoding': 'gzip, deflate',
});

/** Every US fund's ticker with its SEC series and share class: { TICKER: { cik, series, cls } }. */
export async function secFundIndex() {
  return cached('sec-index', async () => {
    const res = await fetch('https://www.sec.gov/files/company_tickers_mf.json', {
      headers: secHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = await res.json();
    const at = (name) => data.fields.indexOf(name);
    return Object.fromEntries(
      data.data.map((row) => [
        String(row[at('symbol')]).toUpperCase(),
        { cik: row[at('cik')], series: row[at('seriesId')], cls: row[at('classId')] },
      ]),
    );
  });
}

/** The holdings in an N-PORT report (its primary_doc.xml). */
export function parseNport(xml) {
  const text = String(xml);
  const asOf = (text.match(/<repPdDate>([^<]+)</) || [])[1] || null;
  const decode = (s) =>
    String(s || '')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&apos;|&#39;/g, "'")
      .trim();
  const tag = (block, name) =>
    decode((block.match(new RegExp(`<${name}>([^<]*)</${name}>`)) || [])[1]);
  const holdings = [];
  for (const [, block] of text.matchAll(/<invstOrSec>([\s\S]*?)<\/invstOrSec>/g)) {
    const weightPct = Number(tag(block, 'pctVal'));
    if (!Number.isFinite(weightPct)) continue;
    const ticker = (block.match(/<ticker value="([^"]+)"/) || [])[1] || null;
    holdings.push({
      symbol: ticker,
      link: null,
      name: tag(block, 'name') || tag(block, 'title'),
      sector: null,
      country: countryName(tag(block, 'invCountry')),
      weightPct,
    });
  }
  holdings.sort((a, b) => b.weightPct - a.weightPct);
  return { asOf, holdings };
}

export async function readSec(bare) {
  const index = await secFundIndex();
  const fund = index?.[bare];
  if (!fund) return null;
  // The series' latest N-PORT report
  const list = await fetch(
    `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${fund.series}&type=NPORT-P&dateb=&owner=include&count=10`,
    { headers: secHeaders(), cache: 'no-store' },
  );
  if (!list.ok) return null;
  const html = await list.text();
  const filing = (html.match(/Archives\/edgar\/data\/(\d+)\/(\d+)\/[\d-]+-index\.htm/) || []).slice(
    1,
  );
  if (filing.length < 2) return null;
  const [cik, accession] = filing;
  const doc = await fetch(
    `https://www.sec.gov/Archives/edgar/data/${cik}/${accession}/primary_doc.xml`,
    { headers: secHeaders(), cache: 'no-store' },
  );
  if (!doc.ok) return null;
  const { asOf, holdings } = parseNport(await doc.text());
  if (holdings.length === 0) return null;
  return {
    source: 'SEC filing (N-PORT)',
    sourceUrl: `https://www.sec.gov/Archives/edgar/data/${cik}/${accession}/`,
    asOf,
    holdings,
    funds: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Sectors: Vanguard and the SEC do not give a stock's sector, so it is looked up in iShares'
// classification (its all-world fund lists close to 10,000 stocks, each with its sector)

const SECTOR_NAMES = { Communication: 'Communication Services' };
const NOT_A_SECTOR = /^(Cash|Other|-|Cash and\/or Derivatives)$/i;

/** iShares' sector name as the app shows sectors. */
export function sectorName(name) {
  const text = String(name || '').trim();
  if (!text || NOT_A_SECTOR.test(text)) return null;
  return SECTOR_NAMES[text] || text;
}

/** A company name made plain, so the same company matches across sources. */
export function plainName(name) {
  return (
    String(name || '')
      .toUpperCase()
      .replace(/&AMP;/g, '&')
      // SEC names end in a place or "The" after a slash (Hershey Co/The, Big Co/OH)
      .replace(/\/[A-Z .]+$/, '')
      .replace(/['’]/g, '')
      .replace(/[.,()/&-]/g, ' ')
      .replace(
        /\b(INC|INCORPORATED|CORP|CORPORATION|CO|COMPANY|LTD|LIMITED|PLC|SA|AG|NV|LLC|LP|COS|HOLDINGS?|GROUP|CLASS [A-Z]|CL [A-Z]|THE|ORD|SHS|COMMON|STOCK)\b/g,
        ' ',
      )
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** iShares cuts names at 16 characters (TEXAS INSTRUMENT): the same cut of any name. */
const cutName = (name) =>
  String(name || '')
    .toUpperCase()
    .replace(/['’]/g, '')
    .replace(/[^A-Z0-9& ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16)
    .trim();

const codeOf = (symbol) =>
  String(symbol || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');

/**
 * The listing a holding with a ticker but no exchange (Vanguard's lists) is: the one iShares
 * stock with that code, or the one of them in the same country or with the same first word.
 */
function byCodeMatch(lookup, row) {
  const list = lookup.byCode.get(codeOf(row.symbol));
  if (!list?.length) return null;
  const word = plainName(row.name).split(' ')[0];
  const fits = list.filter(
    (entry) => (row.country && entry.country === row.country) || (word && entry.firstWord === word),
  );
  const links = new Set(fits.map((entry) => entry.link));
  return links.size === 1 ? fits[0] : null;
}

async function sectorLookup() {
  return cached('sector-lookup', async () => {
    const file = await readIsharesCa('XEQT');
    if (!file) return null;
    const byTicker = new Map();
    const byName = new Map();
    const byCut = new Map();
    // By the bare code (005930, TECKB), each listing it may be: a code alone can mean two stocks
    const byCode = new Map();
    // A name with its country: Merck in the US is not Merck in Germany
    const byNameIn = new Map();
    // A name two stocks share (two share classes) gives no ticker
    const add = (map, key, entry) => {
      if (!key) return;
      const prev = map.get(key);
      if (!prev) map.set(key, entry);
      else if (prev.link !== entry.link) map.set(key, { ...prev, symbol: null, link: null });
    };
    for (const row of file.holdings) {
      const sector = sectorName(row.sector);
      if (!sector) continue;
      const entry = {
        sector,
        symbol: row.link ? row.symbol : null,
        link: row.link || null,
        country: row.country || null,
      };
      if (row.link) {
        byTicker.set(row.link, entry);
        const code = codeOf(row.symbol);
        if (code) {
          const list = byCode.get(code) || [];
          list.push({ ...entry, firstWord: plainName(row.name).split(' ')[0] });
          byCode.set(code, list);
        }
      }
      add(byName, plainName(row.name), entry);
      if (row.country) add(byNameIn, `${plainName(row.name)}|${row.country}`, entry);
      // Only names that were cut: a short whole name would match too much
      const cut = cutName(row.name);
      if (cut.length >= 15) add(byCut, cut, entry);
    }
    return { byTicker, byName, byCut, byCode, byNameIn };
  });
}

/**
 * Each holding with its sector: its own, else iShares' for the same stock (by ticker, or name).
 * A holding with no ticker (SEC lists) also takes iShares' US or Canadian ticker when its name
 * is that one stock's, so it can be matched across funds and opened.
 */
export async function withSectors(holdings) {
  const missing = holdings.some((row) => !sectorName(row.sector) || !row.link || !row.country);
  const lookup = missing ? await sectorLookup().catch(() => null) : null;
  return holdings.map((row) => {
    const own = sectorName(row.sector);
    if (!lookup) return { ...row, sector: own, country: row.country || null };
    const byCode = !row.link && row.symbol ? byCodeMatch(lookup, row) : null;
    const found =
      (row.link && lookup.byTicker.get(row.link)) ||
      byCode ||
      (row.country && lookup.byNameIn.get(`${plainName(row.name)}|${row.country}`)) ||
      lookup.byName.get(plainName(row.name)) ||
      lookup.byCut.get(cutName(row.name)) ||
      null;
    const next = {
      ...row,
      sector: own || found?.sector || null,
      country: row.country || found?.country || null,
    };
    if (!row.symbol && found?.link) {
      next.symbol = found.symbol;
      next.link = found.link;
    } else if (byCode) {
      next.link = byCode.link;
    }
    return next;
  });
}

// ---------------------------------------------------------------------------------------------

/**
 * A fund's full holdings: { source, sourceUrl, asOf, holdings: [{ symbol, name, sector,
 * weightPct }], funds (for a fund of funds, what it holds directly), total } or null when no
 * source has it.
 */
export async function fetchFullHoldings(symbol, { preferSec = false } = {}) {
  const bare = bareTicker(symbol);
  // A US fund's SEC report is dated (Vanguard's own list carries no date), for comparing funds
  const kind =
    preferSec && !isCanadian(symbol) && process.env.SEC_CONTACT_EMAIL
      ? 'sec'
      : fullHoldingsSource(symbol);
  if (!kind) return null;
  return cached(`${kind}:${bare}`, async () => {
    try {
      const result =
        kind === 'ishares-ca'
          ? await readIsharesCa(bare)
          : kind === 'vanguard-ca'
            ? await readVanguardCanada(bare)
            : kind === 'ssga'
            ? ((await readSsga(bare)) ?? (await readSec(bare)))
            : await readSec(bare);
      if (!result) return null;
      return { ...result, holdings: await withSectors(result.holdings) };
    } catch {
      return null;
    }
  });
}
