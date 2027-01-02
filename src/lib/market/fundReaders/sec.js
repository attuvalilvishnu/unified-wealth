import { readSec, secFundIndex, secHeaders } from '../fundHoldings';
import { mixBy } from './shared';

/**
 * US funds from their SEC filings, for funds whose company has no reader of its own: holdings and
 * countries from the latest holdings report (form N-PORT, quarterly, public about two months
 * after its date), fees from the latest prospectus (its tagged fee table). The SEC asks
 * automated readers for a contact address (SEC_CONTACT_EMAIL, kept on the server). The SEC gives
 * no sectors or payout frequency: the market data feed has those.
 */

const SEC = 'https://www.sec.gov';

async function secText(url, tries = 2) {
  const res = await fetch(url, { headers: secHeaders(), cache: 'no-store' });
  // The SEC's servers sometimes time out (502-504): once more, a moment later
  if (res.status >= 502 && res.status <= 504 && tries > 1) {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    return secText(url, tries - 1);
  }
  if (!res.ok) throw new Error(`The SEC answered ${res.status}.`);
  return res.text();
}

/** The series' latest filing of a form: { cik, accession } (accession without dashes), or null. */
async function latestFiling(series, form) {
  const html = await secText(
    `${SEC}/cgi-bin/browse-edgar?action=getcompany&CIK=${series}&type=${form}&dateb=&owner=include&count=10`
  );
  const [, cik, accession] = html.match(/Archives\/edgar\/data\/(\d+)\/(\d+)\/[\d-]+-index\.htm/) || [];
  return cik ? { cik, accession } : null;
}

/**
 * A share class's fees in a prospectus's tagged fee table: { merPct, managementFeePct }, in percent
 * as the table shows them (0.03 for 0.03%). Null when the class isn't in it.
 */
export function readProspectusFees(html, classId) {
  const text = String(html);
  // The contexts that are this class: their definition names it on the class axis (fund companies
  // name contexts as they like, "c2" or "..._C000092055"). A class id is C and 9 digits, so one
  // can't be part of another.
  const contexts = new Set();
  for (const [, id, body] of text.matchAll(/<xbrli:context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/xbrli:context>/g)) {
    if (new RegExp(`ClassAxis">[^<]*${classId}`).test(body)) contexts.add(id);
  }
  const figure = (name) => {
    for (const [, attrs, value] of text.matchAll(/<ix:nonFraction([^>]*)>([^<]*)</g)) {
      if (!attrs.includes(`name="oef:${name}"`)) continue;
      const context = /contextRef="([^"]+)"/.exec(attrs)?.[1] || '';
      if (!contexts.has(context)) continue;
      const number = Number(value.replace(/,/g, ''));
      if (Number.isFinite(number)) return number;
    }
    return null;
  };
  const merPct = figure('ExpensesOverAssets');
  if (merPct === null) return null;
  return { merPct, managementFeePct: figure('ManagementFeesOverAssets') };
}

/** The prospectus's main document: the biggest page in the filing (the fee tables are in it). */
async function prospectusFees({ cik, accession }, classId) {
  const index = JSON.parse(await secText(`${SEC}/Archives/edgar/data/${cik}/${accession}/index.json`));
  const main = (index?.directory?.item || [])
    .filter((item) => /\.htm$/i.test(item.name))
    .sort((a, b) => Number(b.size || 0) - Number(a.size || 0))[0];
  if (!main) return null;
  return readProspectusFees(await secText(`${SEC}/Archives/edgar/data/${cik}/${accession}/${main.name}`), classId);
}

/** Reads one US fund. The prospectus is read again only when a newer one is filed. Throws a plain message. */
export async function readSecFund(row) {
  if (!process.env.SEC_CONTACT_EMAIL) throw new Error('SEC_CONTACT_EMAIL is not set on the server.');
  const ticker = String(row.symbol).toUpperCase();
  const fund = (await secFundIndex())?.[ticker];
  if (!fund) throw new Error('The fund is not in the SEC list of US funds.');

  const holdings = await readSec(ticker);
  if (!holdings?.holdings?.length) throw new Error('No SEC holdings report was found for the fund.');
  const rows = holdings.holdings.filter((item) => item.weightPct > 0);

  // Top holdings stay the market data feed's: the report names them without their tickers
  const values = {
    geographicAllocation: mixBy(rows, (item) => (item.country && item.country !== 'N/A' ? item.country : null)),
    holdingsCountLabel: rows.length.toLocaleString('en-CA'),
  };

  // The prospectus's fees, kept with the fund: its big file is read again only when a newer
  // prospectus is filed, and the fees count as read either way
  const prospectus = await latestFiling(fund.series, '485BPOS');
  const kept = row.data?.secFees;
  if (prospectus && kept?.accession === prospectus.accession) {
    Object.assign(values, { merPct: kept.merPct, managementFeePct: kept.managementFeePct });
  } else if (prospectus) {
    const fees = await prospectusFees(prospectus, fund.cls);
    if (fees) Object.assign(values, fees, { secFees: { accession: prospectus.accession, ...fees } });
  }

  return {
    values,
    checks: { weightSum: rows.reduce((sum, item) => sum + item.weightPct, 0) },
    sourceUrl: holdings.sourceUrl,
    sourceDate: holdings.asOf,
    sourceLabel: 'SEC filings (holdings report and prospectus)',
  };
}
