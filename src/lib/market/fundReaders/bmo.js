import { fetchInstrumentMarketData } from '../instrumentMarketData';
import { fetchBytes, isoDateOf, pdfText, tidyName, tidyParagraph } from './shared';

/**
 * BMO ETFs: the fund's fact sheet, a PDF at df.bmogam.com named after the fund (fees, payout,
 * countries, sectors and top holdings, updated monthly). Its address needs the fund's full name,
 * from the market data feed the first time; then it is kept on the fund's row.
 */

export const bmoFileOf = (name, symbol) =>
  `https://df.bmogam.com/assets/static/etf-profiles-pdfs/${encodeURIComponent(name)}_Factsheet_EN_${String(symbol)
    .replace(/\.(TO|NE)$/i, '')
    .toUpperCase()}.pdf`;

const percent = (text, pattern) => {
  const m = pattern.exec(text);
  return m ? Number(m[1]) : null;
};

/** The lines "Name 12.34%" under a heading, up to the next line that isn't one. */
function weightsAfter(text, heading) {
  const at = text.indexOf(heading);
  if (at < 0) return [];
  const rows = [];
  for (const line of text.slice(at + heading.length).split('\n').map((l) => l.trim())) {
    if (!line || /pie chart$|^As of /i.test(line)) continue;
    const m = /^(.+?)\s+(-?\d+(?:\.\d+)?)%$/.exec(line);
    if (!m) break;
    rows.push({ name: tidyName(m[1]), weightPct: Number(m[2]) });
  }
  return rows;
}

/** The fact sheet's text → its figures. Throws if it isn't the fund's fact sheet. */
export function readBmoFactSheet(text, symbol) {
  const ticker = String(symbol).replace(/\.(TO|NE)$/i, '').toUpperCase();
  const head = /^(\S+) .+? DATA AS OF ([A-Z]{3}) (\d{1,2}), (\d{4})/m.exec(text);
  if (!head || head[1] !== ticker) throw new Error("The BMO fact sheet isn't this fund's.");
  const month = head[2][0] + head[2].slice(1).toLowerCase();
  const frequency = /Distribution frequency (Monthly|Quarterly|Semi-Annual|Annual|Annually)/i.exec(text)?.[1] || null;
  const holdings = weightsAfter(text, 'Top Holdings').filter((row) => !/^cash$/i.test(row.name) && row.weightPct > 0);
  const count = /Number of Securities ([\d,]+)/.exec(text)?.[1];
  return {
    asOf: isoDateOf(`${month} ${head[3]}, ${head[4]}`),
    values: {
      managementFeePct: percent(text, /Management Fee (\d+(?:\.\d+)?)%/),
      // "Management Expense Ratio1 0.28%": the 1 is a footnote mark
      merPct: percent(text, /Management Expense Ratio\d?\s+(\d+(?:\.\d+)?)%/),
      dividendFrequency: frequency === 'Semi-Annual' ? 'Twice a year' : frequency === 'Annually' ? 'Annual' : frequency,
      geographicAllocation: weightsAfter(text, 'Geographic Allocation'),
      sectorAllocation: weightsAfter(text, 'Sector Allocation'),
      topHoldings: holdings.slice(0, 10).map((row) => ({ symbol: null, name: row.name, sector: null, weightPct: row.weightPct })),
      holdingsCountLabel: count || null,
      // The "Portfolio Strategy" paragraph, up to the next heading
      description: tidyParagraph(/Portfolio Strategy\s+([\s\S]+?)\s+Benchmark Info/.exec(text)?.[1]),
    },
  };
}

/** Reads one fund. Throws a plain message. */
export async function readBmo(row, { market = fetchInstrumentMarketData } = {}) {
  let url = row.source_url;
  if (!url) {
    const name = (await market(row.symbol).catch(() => null))?.fundamentals?.name;
    if (!name) throw new Error("The fund's full name, needed for its BMO fact sheet, isn't known.");
    url = bmoFileOf(name, row.symbol);
  }
  const sheet = readBmoFactSheet(await pdfText(await fetchBytes(url)), row.symbol);
  const countries = sheet.values.geographicAllocation.reduce((sum, item) => sum + item.weightPct, 0);
  return {
    values: sheet.values,
    checks: countries > 0 ? { weightSum: countries } : {},
    sourceUrl: url,
    sourceDate: sheet.asOf,
    sourceLabel: 'BMO fact sheet',
  };
}
