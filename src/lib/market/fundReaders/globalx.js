import { fetchBytes, fetchText, isoDateOf, pdfText, tidyName, tidyParagraph } from './shared';

/**
 * Global X Canada: the fund's "ETF Facts" PDF in its site's uploads, which the site lets automated
 * readers fetch (its fund pages it doesn't). The newest one is found through the site's list of
 * uploaded files. It gives the MER, payout, top holdings and its investment mix (sectors, and
 * countries when it lists them). A cash fund with no country mix that invests with Canadian banks
 * (CASH) is Canada, as its ETF Facts say.
 */

const SITE = 'https://www.globalx.ca';

/** The newest ETF Facts for the ticker, from the uploads list [{ source_url, date }]. */
export function newestFacts(list, symbol) {
  const ticker = String(symbol).replace(/\.(TO|NE)$/i, '').toUpperCase();
  const name = `/${ticker}-ETF_Fact_Sheet-EN.pdf`;
  return (
    (Array.isArray(list) ? list : [])
      .filter((item) => String(item?.source_url || '').endsWith(name))
      .sort((a, b) => String(b.date).localeCompare(String(a.date)))[0]?.source_url || null
  );
}

const MIX_HEADINGS = /(Asset & Sector Mix|Sector Mix|Asset Mix|Geographic Mix|Country Mix|Regional Mix|Region Mix)/;

/**
 * The "Investment mix" section → { sectors, countries }: each [{ name, weightPct }], or null when
 * the section has none. "100.3% Cash and Cash Equivalents -0.3% Other Assets less Liabilities"
 */
export function readGlobalXMix(text) {
  const flat = String(text || '').replace(/\s+/g, ' ');
  const section = /Investment mix \([^)]*\)\s*(.+?)\s*How risky is it\?/.exec(flat)?.[1] || '';
  const parts = section.split(MIX_HEADINGS);
  const out = { sectors: null, countries: null };
  for (let i = 1; i < parts.length; i += 2) {
    const heading = parts[i];
    const rows = [];
    for (const m of parts[i + 1].matchAll(/(-?\d+(?:\.\d+)?)%\s+(.+?)(?=\s+-?\d+(?:\.\d+)?%|$)/g)) {
      const weightPct = Number(m[1]);
      const name = m[2].trim();
      if (weightPct > 0 && !/other assets less liabilities/i.test(name)) rows.push({ name, weightPct });
    }
    if (rows.length === 0) continue;
    if (/Geographic|Country|Region/.test(heading)) out.countries = rows;
    else if (!out.sectors) out.sectors = rows;
  }
  return out;
}

/** The ETF Facts text → its figures. Throws if it isn't the fund's. */
export function readGlobalXFacts(text, symbol) {
  const ticker = String(symbol).replace(/\.(TO|NE)$/i, '').toUpperCase();
  if (!new RegExp(`Ticker symbol: ${ticker}\\b`).test(text)) throw new Error("The Global X ETF Facts isn't this fund's.");
  const mer = /Management expense ratio \(MER\):\s*(\d+(?:\.\d+)?)%/i.exec(text);
  const frequency = /Distributions:\s*(Monthly|Quarterly|Semi-Annual|Annual|Annually)/i.exec(text)?.[1] || null;
  const top = /Top 10 investments \(([A-Z][a-z]+ \d{1,2}, \d{4})\)/.exec(text);
  const holdings = [];
  if (top) {
    for (const line of text.slice(top.index + top[0].length).split('\n').map((l) => l.trim())) {
      if (!line) continue;
      const m = /^\d+\.\s+(.+?)\s+(-?\d+(?:\.\d+)?)%$/.exec(line);
      if (!m) break;
      if (Number(m[2]) > 0 && !/^cash$/i.test(m[1])) holdings.push({ name: tidyName(m[1]), weightPct: Number(m[2]) });
    }
  }
  const mix = readGlobalXMix(text);
  const description = tidyParagraph(/What does the ETF invest in\?\s+([\s\S]+?)\s+The charts below/.exec(text)?.[1]);
  // A cash fund with no country mix, investing with Canadian banks (as its ETF Facts say): Canada
  const cashShare = (mix.sectors || []).filter((row) => /cash/i.test(row.name)).reduce((sum, row) => sum + row.weightPct, 0);
  const countries =
    mix.countries || (cashShare >= 95 && /\bCanadian banks\b/i.test(description || '') ? [{ name: 'Canada', weightPct: 100 }] : null);
  const count = Number(/Total number of investments:\s*([\d,]+)/.exec(text)?.[1]?.replace(/,/g, ''));
  // Short month names, as the date reader expects
  const asOf = top ? isoDateOf(top[1].replace(/^([A-Z][a-z]{2})[a-z]*/, '$1')) : null;
  return {
    asOf,
    allListed: Number.isFinite(count) && count <= 10,
    values: {
      merPct: mer ? Number(mer[1]) : null,
      dividendFrequency: frequency === 'Semi-Annual' ? 'Twice a year' : frequency === 'Annually' ? 'Annual' : frequency,
      topHoldings: holdings.map((row) => ({ symbol: null, name: row.name, sector: null, weightPct: row.weightPct })),
      holdingsCountLabel: Number.isFinite(count) ? count.toLocaleString('en-CA') : null,
      // The "What does the ETF invest in?" paragraph, up to the charts note
      description,
      sectorAllocation: mix.sectors,
      geographicAllocation: countries,
    },
  };
}

/** Reads one fund. Throws a plain message. */
export async function readGlobalX(row, { fetchTextImpl = fetchText, fetchBytesImpl = fetchBytes } = {}) {
  const ticker = String(row.symbol).replace(/\.(TO|NE)$/i, '').toUpperCase();
  const list = JSON.parse(
    await fetchTextImpl(
      `${SITE}/wp-json/wp/v2/media?search=${encodeURIComponent(`${ticker}-ETF_Fact_Sheet-EN`)}&per_page=20&_fields=source_url,date`
    )
  );
  const url = newestFacts(list, row.symbol);
  if (!url) throw new Error('No Global X ETF Facts was found for the fund.');
  const facts = readGlobalXFacts(await pdfText(await fetchBytesImpl(url)), row.symbol);
  // All its holdings are listed: they must add up to about 100%
  const sum = facts.values.topHoldings.reduce((total, item) => total + item.weightPct, 0);
  return {
    values: facts.values,
    checks: facts.allListed && sum > 0 ? { weightSum: sum } : {},
    sourceUrl: url,
    sourceDate: facts.asOf,
    sourceLabel: 'Global X ETF Facts',
  };
}
