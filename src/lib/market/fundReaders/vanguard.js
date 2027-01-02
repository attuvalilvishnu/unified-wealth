import { VANGUARD_FUNDS } from '../fundHoldings';
import { fetchText, tidyParagraph } from './shared';

/**
 * Vanguard Canada: the fund's public page on vanguard.ca (management fee, MER, distribution
 * frequency, description and countries). The page's address is found in vanguard.ca's sitemap by
 * Vanguard's fund number, and the page is checked to be that fund's (its PortId). US Vanguard
 * funds are on vanguard.com, not here: the SEC reader covers them.
 */

const SITEMAP = 'https://www.vanguard.ca/en/sitemap.xml';
const bareOf = (symbol) => String(symbol).replace(/\.(TO|NE)$/i, '').toUpperCase();

/** Vanguard's fund number for a Canadian Vanguard ETF, or null. */
export function vanguardNumberOf(symbol) {
  const number = VANGUARD_FUNDS[bareOf(symbol)];
  return number && number.startsWith('9') ? number : null;
}

/** The fund page's address from the sitemap's text, or null. */
export function vanguardPageIn(sitemap, number) {
  const re = new RegExp(`<loc>(https://www\\.vanguard\\.ca/en/product/etf/[a-z-]+/${number}/[a-z0-9-]+)</loc>`);
  return re.exec(String(sitemap))?.[1] || null;
}

const FREQUENCY = { Monthly: 'Monthly', Quarterly: 'Quarterly', 'Semi-Annually': 'Twice a year', Annually: 'Annual', Annual: 'Annual' };
const REGIONS = 'North America|Europe|Pacific|Emerging Markets|Middle East|Latin America|Africa|Other';
// Vanguard's country names → the app's (regions.js)
const COUNTRY = { 'United States of America': 'United States', 'Republic Of Korea': 'Korea (South)', 'Republic of Korea': 'Korea (South)' };
const MONTHS = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };

const decode = (text) =>
  String(text || '')
    .replace(/&#38;|&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'");

/** 'Nov 30 2026' → '2026-11-30' */
function isoOf(text) {
  const m = /([A-Z][a-z]{2}) (\d{1,2}),? (\d{4})/.exec(text || '');
  if (!m || !MONTHS[m[1]]) return null;
  return `${m[3]}-${String(MONTHS[m[1]]).padStart(2, '0')}-${m[2].padStart(2, '0')}`;
}

/**
 * The fund page → { managementFeePct, merPct, dividendFrequency, description,
 * geographicAllocation, asOf }. Throws if the page isn't the fund's.
 */
export function readVanguardPage(html, number) {
  const page = String(html);
  const jsonText = /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/.exec(page)?.[1];
  let product = null;
  try {
    product = jsonText ? JSON.parse(jsonText) : null;
  } catch {
    product = null;
  }
  const portId = (product?.identifier || []).find((id) => id?.name === 'PortId')?.value;
  if (String(portId) !== String(number)) throw new Error("The Vanguard page isn't this fund's.");

  const text = tidyParagraph(decode(page.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' '))) || '';
  const facts = /Fund facts (.+?) Performance/.exec(text)?.[1] || '';
  const pct = (label) => {
    const m = new RegExp(`${label} (\\d+(?:\\.\\d+)?)%`).exec(facts);
    return m ? Number(m[1]) : null;
  };
  const frequency = /Distribution frequency (Monthly|Quarterly|Semi-Annually|Annually|Annual)\b/.exec(facts)?.[1];

  // "Country Region Fund% [Benchmark% Variance%]" rows; the page lists the biggest countries
  const block = /Market allocation As at (\w{3} \d{1,2},? \d{4}) Country Region Fund Benchmark Variance \+\/- (.+?) Download/.exec(text);
  const rows = [];
  if (block) {
    const body = block[2].replace(/— Not available/g, ' ').replace(/\s+/g, ' ');
    const re = new RegExp(`\\s*(.+?) (?:${REGIONS}) (\\d+(?:\\.\\d+)?)%(?: [+-]?\\d+(?:\\.\\d+)?%){0,2}`, 'g');
    for (const m of body.matchAll(re)) {
      const weightPct = Number(m[2]);
      if (weightPct > 0) rows.push({ name: COUNTRY[m[1].trim()] || m[1].trim(), weightPct });
    }
  }
  const countries = [...rows].filter((row) => row.name !== 'Other').sort((a, b) => b.weightPct - a.weightPct);
  const shown = countries.slice(0, 8).map((row) => ({ name: row.name, weightPct: Number(row.weightPct.toFixed(2)) }));
  const listed = rows.reduce((sum, row) => sum + row.weightPct, 0);
  // Countries past the eighth, and what the page's list leaves out, are "Other"
  const other = countries.slice(8).reduce((sum, row) => sum + row.weightPct, 0) + Math.max(0, 100 - listed) + (rows.find((r) => r.name === 'Other')?.weightPct || 0);
  if (shown.length > 0 && other >= 0.01) shown.push({ name: 'Other', weightPct: Number(other.toFixed(2)) });

  return {
    managementFeePct: pct('Management Fee'),
    merPct: pct('Management Expense Ratio \\(MER\\)'),
    dividendFrequency: FREQUENCY[frequency] || null,
    description: tidyParagraph(decode(product?.description)) || null,
    geographicAllocation: shown.length > 0 ? shown : null,
    listedPct: listed,
    asOf: block ? isoOf(block[1]) : null,
  };
}

/** Reads one fund. Throws a plain message. */
export async function readVanguard(row, { fetchTextImpl = fetchText, today = new Date() } = {}) {
  const number = vanguardNumberOf(row.symbol);
  if (!number) throw new Error('No Vanguard Canada fund number for this fund yet.');
  const url = vanguardPageIn(await fetchTextImpl(SITEMAP), number);
  if (!url) throw new Error("This fund isn't in vanguard.ca's fund list.");
  const page = readVanguardPage(await fetchTextImpl(url), number);
  return {
    values: {
      managementFeePct: page.managementFeePct,
      merPct: page.merPct,
      dividendFrequency: page.dividendFrequency,
      description: page.description,
      geographicAllocation: page.geographicAllocation,
    },
    // The listed countries should come to about all of the fund
    checks: page.geographicAllocation ? { weightSum: page.listedPct } : {},
    sourceUrl: url,
    sourceDate: page.asOf || today.toISOString().slice(0, 10),
    sourceLabel: 'Vanguard Canada fund page',
  };
}
