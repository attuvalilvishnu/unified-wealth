import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { resetRateLimiter } from '@/lib/validation/rateLimit';

vi.mock('@/lib/supabase/server', () => ({ getAuthenticatedContext: vi.fn(), createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
// The market data feed: no fund here holds just one other fund unless a test says so
vi.mock('@/lib/market/instrumentMarketData', () => ({
  fetchInstrumentMarketData: vi.fn().mockResolvedValue({ fundamentals: { topHoldings: [] } }),
}));

import { getAuthenticatedContext } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sendPushToUser } from '@/lib/push/sendPush';
import { missingDetails } from '@/lib/market/missingDetails';
import { addFund, failedCheck, issuerKeyOf, mergeValues, missingOf, needsAdmin, refreshAll, refreshFund } from '@/lib/market/fundDetails';
import { readEvolveHoldings } from '@/lib/market/fundReaders/evolve';
import { findISharesPage, readISharesHoldings, readISharesPage } from '@/lib/market/fundReaders/ishares';
import { readProspectusFees } from '@/lib/market/fundReaders/sec';
import { readBmoFactSheet } from '@/lib/market/fundReaders/bmo';
import { newestFacts, readGlobalXFacts } from '@/lib/market/fundReaders/globalx';
import { readFollow } from '@/lib/market/fundReaders/follow';
import { POST as report } from '@/app/api/fund-details/route';
import { DELETE as adminDelete, POST as adminAction } from '@/app/api/admin/fund-details/route';
import { POST as runJob } from '@/app/api/cron/fund-details/route';
import { MissingDetails } from '@/components/holdings/MissingDetails';
import { FundDetailsCard, heldValues, sourceOf, statusOf, tagsOf, valueSources } from '@/components/admin/FundDetailsCard';

// Made-up people, funds and files
const ADMIN = { id: 'a1', email: 'boss@example.com', app_metadata: {} };
const MEMBER = { id: 'm1', email: 'm@example.com', app_metadata: {} };
const signedIn = (user) => getAuthenticatedContext.mockResolvedValue({ configured: true, user, supabase: {} });
const NOW = new Date('2027-01-01T12:00:00Z');
const PAID = [{ date: '2026-12-30', amount: 0.036 }];
const FILLED = { merPct: 0.2, geographicAllocation: [{ name: 'Canada', weightPct: 100 }] };
// The same values, all from the fund's reader
const READ = { ...FILLED, autoFields: ['merPct', 'geographicAllocation'] };

/** An in-memory fund_details table, behind the calls the module makes. */
function fakeAdmin(rows = []) {
  const table = new Map(rows.map((row) => [row.symbol, { ...row }]));
  const users = [ADMIN, MEMBER];
  return {
    table,
    auth: { admin: { listUsers: vi.fn().mockResolvedValue({ data: { users }, error: null }) } },
    from: () => ({
      select: () => ({
        eq: (_col, symbol) => ({ maybeSingle: async () => ({ data: table.get(symbol) || null, error: null }) }),
        order: async () => ({ data: [...table.values()].sort((a, b) => a.symbol.localeCompare(b.symbol)), error: null }),
      }),
      delete: () => ({
        eq: async (_col, symbol) => {
          table.delete(symbol);
          return { error: null };
        },
      }),
      upsert: async (row) => {
        table.set(row.symbol, { ...row });
        return { error: null };
      },
    }),
  };
}
const reader = (values, extra = {}) => vi.fn().mockResolvedValue({ values, checks: {}, sourceLabel: 'Made-up file', sourceDate: '2026-12-31', ...extra });
const post = (handler, body, headers = {}) =>
  handler(new Request('http://localhost/x', { method: 'POST', headers, body: JSON.stringify(body) }));

const env = { ...process.env };
beforeEach(() => {
  process.env.ADMIN_EMAIL = 'boss@example.com';
  resetRateLimiter();
});
afterEach(() => {
  process.env = { ...env };
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('what a page misses', () => {
  it('a new ETF: fees, yield (it pays) and holdings; fund size Yahoo has', () => {
    expect(missingDetails({ assetType: 'ETF', profile: { aumLabel: '$1.5M CAD' }, dividends: PAID, now: NOW })).toEqual([
      'Fees',
      'Dividend yield',
      'Holdings',
    ]);
  });

  it('a full ETF, a stock that pays nothing, and crypto miss nothing', () => {
    const full = { merPct: 0.2, aumLabel: '$7B', dividendYieldPct: 1.9, underlyingEtfs: [{ symbol: 'A' }] };
    expect(missingDetails({ assetType: 'ETF', profile: full, dividends: PAID, now: NOW })).toEqual([]);
    expect(missingDetails({ assetType: 'Equity', profile: { sector: 'Tech', description: 'x' }, now: NOW })).toEqual([]);
    expect(missingDetails({ assetType: 'Crypto', profile: {}, now: NOW })).toEqual([]);
  });
});

describe('the fund company readers', () => {
  it('iShares: fees, payout and the holdings file from the fund page', () => {
    const html = `
      <div><span>Management Fee</span> <span>0.17%</span></div>
      <div><span>Management Expense Ratio (MER)</span> <span>as of Jun 30, 2026</span> <span>0.19%</span></div>
      <div><span>Distribution Frequency</span> <span>Quarterly</span></div>
      <a href="/ca/products/1/fund/1.ajax?fileType=csv&amp;fileName=XAAA_holdings">x</a>
      <h3 class="carousel-header">INVESTMENT OBJECTIVE</h3>
      <div class="fund_objective fund-narratives">
      The Fund seeks made-up growth &amp; income.
      </div>`;
    const page = readISharesPage(html);
    expect(page.description).toBe('The Fund seeks made-up growth & income.');
    expect(page.managementFeePct).toBe(0.17);
    expect(page.merPct).toBe(0.19);
    expect(page.dividendFrequency).toBe('Quarterly');
    expect(page.holdingsFile).toBe('https://www.blackrock.com/ca/products/1/fund/1.ajax?fileType=csv&fileName=XAAA_holdings');
  });

  it('iShares US: expense ratio, holdings count and the holdings file', () => {
    const html = `
      <span>Expense Ratio:</span> <span>Fees as stated in the prospectus</span> <strong>0.03%</strong>
      <span>Distribution Frequency</span> <span>Quarterly</span>
      <span>Number of Holdings</span> <span>2,422</span> <span>as of Dec 31, 2026</span>
      <span>Fund Inception</span> <span>Jan 20, 2004</span>
      <a href="/us/products/9/made-up-etf/latest-holdings.csv">x</a>`;
    const page = readISharesPage(html, 'https://www.ishares.com');
    expect(page).toMatchObject({ merPct: 0.03, dividendFrequency: 'Quarterly', holdingsCount: 2422, inceptionDate: '2004-01-20' });
    expect(page.holdingsFile).toBe('https://www.ishares.com/us/products/9/made-up-etf/latest-holdings.csv');
    const list = '<tr><td><a href="/us/products/9/made-up-etf">IAAA</a></td></tr>';
    expect(findISharesPage(list, 'IAAA')).toBe('https://www.ishares.com/us/products/9/made-up-etf');
  });

  it('a typed-in fund gets a reader from the company name saved with its values', async () => {
    const admin = fakeAdmin([{ symbol: 'IAAA', data: { issuer: 'BlackRock iShares' }, status: 'no_reader' }]);
    const next = await refreshFund(admin, admin.table.get('IAAA'), { now: NOW, readers: { ishares: reader(FILLED) } });
    expect(next).toMatchObject({ status: 'ok', issuer: 'ishares' });
  });

  it('iShares: finds the fund page in the product list by its ticker', () => {
    const list = '<tr><td><a href="/ca/investors/en/products/111/x">XAAA</a></td></tr><tr><td><a href="/ca/investors/en/products/222/y">XBBB</a></td></tr>';
    expect(findISharesPage(list, 'XBBB.TO')).toContain('/products/222/');
  });

  it('iShares: holdings file weights and countries', () => {
    const csv = [
      'Fund Holdings as of,"Dec 31, 2026"',
      '',
      'Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Notional Value,Shares,Price,Location,Exchange,Currency',
      '"XAAA","MADE UP CANADA ETF","Equity","Equity","1","60.00","1","1","1","Canada","TSX","CAD"',
      '"XBBB","MADE UP US ETF","Equity","Equity","1","40.00","1","1","1","United States","TSX","CAD"',
    ].join('\n');
    const out = readISharesHoldings(csv);
    expect(Math.round(out.directWeightSum)).toBe(100);
    expect(out.countryAllocation.map((row) => row.name)).toEqual(['Canada', 'United States']);
  });

  it('Evolve: fractions become percents, and a fund of ETFs lists them', () => {
    const csv = [
      'TICKER,PORTFOLIO_MWEIGHT,POSITION,SECURITY_NAME,GICS_SECTOR_NAME,GICS_SECTOR_NAME_FR,COUNTRY,COUNTRY_FR,LAST_PRICE,VALUE',
      '"AAA US EQUITY",6.00E-01,1,"Made Up Dividend ETF",EQUITY,Actions,"United States","Etats-Unis",1,1',
      '"BBB CN EQUITY",4.00E-01,1,"Made Up Canada ETF",EQUITY,Actions,Canada,Canada,1,1',
    ].join('\n');
    const out = readEvolveHoldings(csv);
    expect(out.underlyingEtfs.map((row) => [row.symbol, row.weightPct])).toEqual([
      ['AAA', 60],
      ['BBB.TO', 40],
    ]);
    expect(out.weightSum).toBe(100);
  });

  it("SEC: a share class's fees from the prospectus's tagged fee table, however contexts are named", () => {
    const context = (id, cls) =>
      `<xbrli:context xmlns="" id="${id}"><xbrli:entity><xbrli:segment><xbrldi:explicitMember dimension="oef:ClassAxis">x:${cls}Member</xbrldi:explicitMember></xbrli:segment></xbrli:entity></xbrli:context>`;
    const fee = (name, id, value) => `<ix:nonFraction unitRef="pure" contextRef="${id}" name="oef:${name}" scale="-2">${value}</ix:nonFraction>`;
    const html = [
      context('c2', 'C000000001'),
      context('c9', 'C000000002'),
      fee('ExpensesOverAssets', 'c2', '0.35'),
      fee('ExpensesOverAssets', 'c9', '0.15'),
      fee('ManagementFeesOverAssets', 'c9', '0.15'),
    ].join('');
    expect(readProspectusFees(html, 'C000000002')).toEqual({ merPct: 0.15, managementFeePct: 0.15 });
    expect(readProspectusFees(html, 'C000000003')).toBeNull();
  });

  it('BMO: fees, payout, countries, sectors and holdings from the fact sheet', () => {
    const text = [
      'ZBBB BMO Made Up Banks ETF DATA AS OF NOV 30, 2026',
      'Maximum Annual Management Fee 0.25%',
      'Management Expense Ratio1 0.28%',
      'Distribution frequency Monthly',
      'Number of Securities 2',
      'Sector Allocation',
      'Sector Allocation pie chart',
      'Financials 100.00%',
      'Geographic Allocation',
      'Geographic allocation pie chart',
      'Canada 100.00%',
      'Top Holdings',
      'As of Nov 30, 2026',
      'Made Up Bank 50.10%',
      'Other Made Up Bank 50.01%',
      'Cash -0.11%',
      'The portfolio holdings are subject to change',
      'Portfolio Strategy',
      'The made-up ETF tracks the Made Up Index , net of',
      'expenses.',
      'Benchmark Info',
      'The Made Up Index holds banks.',
    ].join('\n');
    const sheet = readBmoFactSheet(text, 'ZBBB.TO');
    expect(sheet.values.description).toBe('The made-up ETF tracks the Made Up Index, net of expenses.');
    expect(sheet.asOf).toBe('2026-11-30');
    expect(sheet.values).toMatchObject({ managementFeePct: 0.25, merPct: 0.28, dividendFrequency: 'Monthly', holdingsCountLabel: '2' });
    expect(sheet.values.geographicAllocation).toEqual([{ name: 'Canada', weightPct: 100 }]);
    expect(sheet.values.topHoldings.map((row) => row.name)).toEqual(['Made Up Bank', 'Other Made Up Bank']);
    expect(() => readBmoFactSheet(text, 'ZCCC.TO')).toThrow(/isn't this fund's/);
  });

  it('Global X: the newest ETF Facts, and its MER, payout and holdings', () => {
    const list = [
      { date: '2026-07-15T09:00:00', source_url: 'https://www.globalx.ca/wp-content/uploads/2026/07/GAAA-ETF_Fact_Sheet-EN.pdf' },
      { date: '2026-08-19T09:00:00', source_url: 'https://www.globalx.ca/wp-content/uploads/2026/08/GAAA-ETF_Fact_Sheet-EN.pdf' },
      { date: '2026-09-01T09:00:00', source_url: 'https://www.globalx.ca/wp-content/uploads/2026/09/GAAA.L-ETF_Fact_Sheet-EN.pdf' },
    ];
    expect(newestFacts(list, 'GAAA.TO')).toContain('/2026/08/GAAA-ETF');
    const text = [
      'Management expense ratio (MER): 0.11%',
      'Distributions: Monthly',
      'Ticker symbol: GAAA',
      'Top 10 investments (June 30, 2026)',
      '1. Made Up Bank Cash Account 60.0%',
      '2. Other Bank Cash Account 40.1%',
      '3. Cash 0.0%',
      'Total percentage of top 3 investments 100.1%',
      'Total number of investments: 2',
      'What does the ETF invest in?',
      'The ETF seeks made-up income from bank',
      'deposit accounts.',
      "The charts below give you a snapshot of the ETF's investments.",
    ].join('\n');
    const facts = readGlobalXFacts(text, 'GAAA.TO');
    expect(facts.values.description).toBe('The ETF seeks made-up income from bank deposit accounts.');
    expect(facts.asOf).toBe('2026-06-30');
    expect(facts.allListed).toBe(true);
    expect(facts.values).toMatchObject({ merPct: 0.11, dividendFrequency: 'Monthly', holdingsCountLabel: '2' });
    expect(facts.values.topHoldings).toHaveLength(2);
  });

  it('Follow: a fund holding one fund takes its countries; a stock or a hand-entered fund is not followed', async () => {
    const market = vi.fn().mockResolvedValue({ fundamentals: { topHoldings: [{ symbol: 'VAAA', name: 'Made Up ETF', weightPct: 100 }] } });
    const inner = { symbol: 'VAAA', status: 'ok', issuer: 'sec', data: { ...FILLED, holdingsCountLabel: '500' }, source_label: 'SEC filings', source_date: '2026-09-30' };
    const read = await readFollow({ symbol: 'VFFF.TO' }, { market, getRow: async () => inner });
    expect(read.values.geographicAllocation).toEqual(FILLED.geographicAllocation);
    expect(read.values.holdingsCountLabel).toBe('500 (via VAAA)');
    expect(read.sourceLabel).toBe('Follows VAAA, from SEC filings');
    expect(await readFollow({ symbol: 'VFFF.TO' }, { market, getRow: async () => null })).toBeNull();
    await expect(readFollow({ symbol: 'VFFF.TO' }, { market, getRow: async () => ({ ...inner, status: 'no_reader' }) })).rejects.toThrow(/isn't read automatically/);
    const spread = vi.fn().mockResolvedValue({ fundamentals: { topHoldings: [{ symbol: 'A', weightPct: 40 }] } });
    expect(await readFollow({ symbol: 'VFFF.TO' }, { market: spread, getRow: async () => inner })).toBeNull();
  });

  it('a file in another layout is refused, not guessed', () => {
    expect(() => readEvolveHoldings('A,B\n1,2')).toThrow(/expected layout/);
  });
});

describe('the fund details table', () => {
  it('picks a reader: iShares (Canada and US), Evolve, BMO, Global X and Vanguard (Canada), else the SEC for a US fund', () => {
    expect(issuerKeyOf('iShares', 'XAAA.TO')).toBe('ishares');
    expect(issuerKeyOf('BlackRock iShares', 'IAAA')).toBe('ishares');
    expect(issuerKeyOf('Evolve Funds Group', 'EAAA')).toBe('sec');
    expect(issuerKeyOf('Evolve Funds Group', 'EAAA.TO')).toBe('evolve');
    expect(issuerKeyOf('Vanguard', 'VAAA.TO')).toBe('vanguard');
    expect(issuerKeyOf('Purpose Investments', 'PAAA.TO')).toBeNull();
    // Any other US fund: its SEC filings (US Vanguard funds too)
    expect(issuerKeyOf('Vanguard', 'VAAA')).toBe('sec');
  });

  it('refuses a read that does not add up, or odd fees', () => {
    expect(failedCheck({ values: {}, checks: { weightSum: 60 } })).toMatch(/not about 100%/);
    expect(failedCheck({ values: { merPct: 7 } })).toMatch(/outside/);
    expect(failedCheck({ values: { merPct: 0.2 }, checks: { weightSum: 99.6 } })).toBeNull();
  });

  it('keeps hand-entered values the reader did not get', () => {
    expect(mergeValues({ merPct: 0.2, aumLabel: '$1M' }, { aumLabel: null, topHoldings: [{ symbol: 'A' }] })).toEqual({
      merPct: 0.2,
      aumLabel: '$1M',
      topHoldings: [{ symbol: 'A' }],
    });
    expect(missingOf({})).toEqual(['Fees', 'Countries']);
    expect(missingOf(FILLED)).toEqual([]);
  });

  it('a new fund is filled at once; a failed read keeps the old values and says why', async () => {
    const admin = fakeAdmin();
    const row = await addFund(admin, 'XAAA.TO', { issuerName: 'iShares', now: NOW, readers: { ishares: reader(FILLED) } });
    expect(row).toMatchObject({ status: 'ok', issuer: 'ishares', updated_by: 'job', source_date: '2026-12-31' });
    expect(row.data.autoFields).toEqual(['merPct', 'geographicAllocation']);

    const broken = vi.fn().mockRejectedValue(new Error('Site said 500'));
    const next = await refreshFund(admin, admin.table.get('XAAA.TO'), { now: NOW, readers: { ishares: broken } });
    expect(next).toMatchObject({ status: 'failed', last_error: 'Site said 500', data: FILLED });
  });

  it('a fund no company reader covers follows the one fund it holds', async () => {
    const admin = fakeAdmin([
      { symbol: 'VAAA', issuer: 'sec', status: 'ok', data: READ, source_label: 'SEC filings', source_date: '2026-09-30' },
      { symbol: 'VFFF.TO', data: { issuer: 'Vanguard Canada', merPct: 0.09 }, status: 'no_reader' },
    ]);
    const follow = (row, ctx) =>
      readFollow(row, { ...ctx, market: async () => ({ fundamentals: { topHoldings: [{ symbol: 'VAAA', weightPct: 100 }] } }) });
    const next = await refreshFund(admin, admin.table.get('VFFF.TO'), { now: NOW, readers: { follow } });
    expect(next).toMatchObject({ status: 'ok', issuer: 'follow', source_date: '2026-09-30' });
    expect(next.data.merPct).toBe(0.09);
    expect(next.data.geographicAllocation).toEqual(FILLED.geographicAllocation);
  });

  it("a hand-entered value Yahoo gives is dropped, so the page shows Yahoo's; a reader's stays", async () => {
    const admin = fakeAdmin([{ symbol: 'VAAA.TO', data: { ...FILLED, managementFeePct: 0.2, description: 'old', yahooFields: ['aumLabel'] }, status: 'no_reader' }]);
    const market = async () => ({ fundamentals: { merPct: 0.22, description: 'Live words', topHoldings: [] }, dividends: [] });
    const next = await refreshFund(admin, admin.table.get('VAAA.TO'), { now: NOW, readers: {}, market });
    expect(next.data.merPct).toBeUndefined();
    expect(next.data.description).toBeUndefined();
    expect(next.data.managementFeePct).toBe(0.2);
    // Nothing about Yahoo is kept (its values are live on the fund page); a fee from it is not missing
    expect(next.data).not.toHaveProperty('yahooFields');
    expect(next.missing).toEqual([]);
    expect(valueSources(next)).toEqual({ auto: [], typed: ['Management fee', 'Countries'] });
    const read = await refreshFund(admin, { symbol: 'XAAA.TO', issuer: 'ishares', data: {}, status: 'failed' }, { now: NOW, readers: { ishares: reader(FILLED) }, market });
    expect(read.data.merPct).toBe(0.2);
  });

  it('a fund no reader covers is saved for the admin', async () => {
    const admin = fakeAdmin();
    const row = await addFund(admin, 'PAAA.TO', { issuerName: 'Purpose Investments', now: NOW });
    expect(row.status).toBe('no_reader');
    expect(row.data.issuer).toBe('Purpose Investments');
    expect(needsAdmin(row)).toBe(true);
    expect(needsAdmin({ ...row, data: FILLED })).toBe(false);
  });

  it("page visits read a fund's site at most once a day; the admin's Refresh always does", async () => {
    const admin = fakeAdmin([{ symbol: 'XAAA.TO', issuer: 'ishares', data: {}, status: 'failed', checked_at: '2027-01-01T08:00:00Z' }]);
    const read = reader(FILLED);
    await addFund(admin, 'XAAA.TO', { now: NOW, readers: { ishares: read } });
    expect(read).not.toHaveBeenCalled();
    await addFund(admin, 'XAAA.TO', { force: true, now: NOW, readers: { ishares: read } });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('tells the members who asked once a fund is filled, then forgets them', async () => {
    const admin = fakeAdmin([{ symbol: 'XAAA.TO', issuer: 'ishares', data: {}, status: 'failed', asked_by: ['m1'] }]);
    const send = vi.fn().mockResolvedValue(undefined);
    const next = await refreshFund(admin, admin.table.get('XAAA.TO'), { now: NOW, readers: { ishares: reader(FILLED) }, send });
    expect(next.asked_by).toEqual([]);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ userId: 'm1', title: 'Fund details are in' }));
  });

  it('the every-2-weeks run returns only what needs the admin', async () => {
    const admin = fakeAdmin([
      { symbol: 'XAAA.TO', issuer: 'ishares', data: {}, status: 'ok' },
      { symbol: 'VAAA.TO', data: FILLED, status: 'no_reader' },
      { symbol: 'XBBB.TO', issuer: 'ishares', data: {}, status: 'ok' },
    ]);
    const read = vi.fn(async (row) => {
      if (row.symbol === 'XBBB.TO') throw new Error('Gone');
      return { values: FILLED, checks: {}, sourceLabel: 'x', sourceDate: '2026-12-31' };
    });
    const problems = await refreshAll(admin, { now: NOW, readers: { ishares: read } });
    expect(problems.map((row) => row.symbol)).toEqual(['XBBB.TO']);

    // The admin's Refresh all leaves manual funds alone
    const before = admin.table.get('VAAA.TO').checked_at;
    await refreshAll(admin, { now: new Date('2027-01-02T12:00:00Z'), readers: { ishares: read }, autoOnly: true });
    expect(admin.table.get('VAAA.TO').checked_at).toBe(before);
  });
});

describe('the routes', () => {
  it('a fund page adds the fund; a member asking tells the admin', async () => {
    const admin = fakeAdmin();
    createAdminClient.mockReturnValue(admin);
    signedIn(MEMBER);
    const res = await post(report, { symbol: 'vaaa.to', issuer: 'Purpose Investments', asked: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'no_reader', asked: true });
    expect(admin.table.get('VAAA.TO').asked_by).toEqual(['m1']);
    const titles = sendPushToUser.mock.calls.map(([arg]) => arg.title);
    expect(titles).toEqual(['Fund details need you', 'Fund details asked for']);
  });

  it('refuses anyone signed out, and a bad symbol', async () => {
    getAuthenticatedContext.mockResolvedValue({ configured: true, user: null });
    expect((await post(report, { symbol: 'XAAA.TO' })).status).toBe(401);
    signedIn(MEMBER);
    createAdminClient.mockReturnValue(fakeAdmin());
    expect((await post(report, { symbol: '<x>' })).status).toBe(400);
  });

  it("the admin's actions are the admin's only", async () => {
    createAdminClient.mockReturnValue(fakeAdmin([{ symbol: 'VAAA.TO', data: FILLED, status: 'no_reader' }]));
    signedIn(MEMBER);
    expect((await post(adminAction, { all: true })).status).toBe(404);
    signedIn(ADMIN);
    const res = await post(adminAction, { symbol: 'VBBB.TO', issuer: 'Purpose Investments' });
    expect((await res.json()).rows.map((row) => row.symbol)).toEqual(['VAAA.TO', 'VBBB.TO']);
  });

  it('the admin deletes a fund; a member cannot', async () => {
    const admin = fakeAdmin([{ symbol: 'VAAA.TO', data: FILLED, status: 'no_reader' }]);
    createAdminClient.mockReturnValue(admin);
    const del = (body) => adminDelete(new Request('http://localhost/x', { method: 'DELETE', body: JSON.stringify(body) }));
    signedIn(MEMBER);
    expect((await del({ symbol: 'VAAA.TO' })).status).toBe(404);
    signedIn(ADMIN);
    expect(await (await del({ symbol: 'VAAA.TO' })).json()).toEqual({ rows: [] });
    expect(admin.table.size).toBe(0);
  });

  it('the job needs the schedule secret', async () => {
    process.env.CRON_SECRET = 'made-up-secret';
    createAdminClient.mockReturnValue(fakeAdmin([{ symbol: 'VAAA.TO', data: FILLED, status: 'no_reader' }]));
    expect((await post(runJob, {}, { authorization: 'Bearer wrong' })).status).toBe(401);
    const res = await post(runJob, {}, { authorization: 'Bearer made-up-secret' });
    expect(await res.json()).toEqual({ ok: true, problems: [] });
    expect(sendPushToUser).not.toHaveBeenCalled();
  });
});

describe('on screen', () => {
  it('the fund page adds the gap, and Ask sends it as asked', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'no_reader', asked: false }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<MissingDetails symbol="NEWF.TO" missing={['Fees', 'Holdings']} issuer="Made Up Funds" enabled />);
    expect(screen.getByText(/Missing: fees, holdings\./)).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ symbol: 'NEWF.TO', issuer: 'Made Up Funds' });

    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ status: 'no_reader', asked: true }) });
    fireEvent.click(screen.getByRole('button', { name: 'Ask for these details' }));
    expect(await screen.findByText(/Asked\. You'll get a notice/)).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).asked).toBe(true);
  });

  it('a gap the reader fills at once reloads the page details', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'ok', asked: false }) }));
    const onFilled = vi.fn();
    render(<MissingDetails symbol="XAAA.TO" missing={['Fees']} enabled onFilled={onFilled} />);
    await waitFor(() => expect(onFilled).toHaveBeenCalledTimes(1));
  });

  it('nothing missing sends nothing', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<MissingDetails symbol="FULL.TO" missing={[]} enabled />);
    expect(container).toBeEmptyDOMElement();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the Admin card lists every fund, and Refresh reads one again', async () => {
    expect(statusOf({ status: 'no_reader', data: FILLED }).label).toBe('Manual, not updated');
    expect(heldValues(FILLED)).toEqual(['MER', 'Countries']);
    const rows = [
      { symbol: 'XAAA.TO', status: 'ok', data: READ, source_label: 'Made-up file', source_date: '2026-12-31', checked_at: '2027-01-01T07:00:00Z' },
      { symbol: 'XBBB.TO', status: 'failed', data: {}, missing: ['Fees'], last_error: 'Site said 500' },
    ];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rows: [rows[0], { ...rows[1], status: 'ok', data: READ, last_error: null }] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<FundDetailsCard rows={rows} />);
    expect(screen.getByText('2 funds · 2 auto-read · 0 manual · 1 failed')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'XAAA' })).toHaveAttribute('href', '/positions/XAAA.TO');
    expect(screen.getByText('Site said 500')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Refresh XBBB' }));
    expect(await screen.findByText('XBBB: auto-updated.')).toBeInTheDocument();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ symbol: 'XBBB.TO' });
    expect(screen.queryByText('Site said 500')).toBeNull();
  });

  it('the Admin card finds a fund by symbol, and deletes one after a second tap', async () => {
    const rows = [
      { symbol: 'XAAA.TO', status: 'ok', data: READ },
      { symbol: 'VBBB', status: 'no_reader', data: FILLED },
    ];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ rows: [rows[0]] }) });
    vi.stubGlobal('fetch', fetchMock);
    render(<FundDetailsCard rows={rows} />);
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search funds' }), { target: { value: 'vb' } });
    expect(screen.queryByRole('link', { name: 'XAAA' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Delete VBBB' }));
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete for good' }));
    expect(await screen.findByText('Deleted VBBB.')).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'DELETE', body: JSON.stringify({ symbol: 'VBBB' }) });
    expect(screen.getByText('No funds match.')).toBeInTheDocument();
  });

  it("the Admin card adds a fund from the app's symbol search", async () => {
    const fetchMock = vi.fn(async (url) =>
      String(url).startsWith('/api/instruments/search')
        ? { ok: true, json: async () => ({ results: [{ symbol: 'XNEW.TO', name: 'iShares Made Up ETF', exchange: 'TOR' }] }) }
        : { ok: true, json: async () => ({ rows: [{ symbol: 'XNEW.TO', status: 'ok', data: READ }] }) }
    );
    vi.stubGlobal('fetch', fetchMock);
    render(<FundDetailsCard rows={[]} />);
    const box = screen.getByRole('textbox', { name: 'Add a fund by symbol' });
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'xnew' } });
    fireEvent.click(await screen.findByRole('option', { name: /XNEW/ }));
    expect(await screen.findByText('XNEW: auto-updated.')).toBeInTheDocument();
    const added = fetchMock.mock.calls.find(([url]) => url === '/api/admin/fund-details');
    expect(JSON.parse(added[1].body)).toEqual({ symbol: 'XNEW.TO', issuer: 'iShares Made Up ETF' });

    // Now in the list: not offered again
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: 'xnew ' } });
    expect(await screen.findByText('Already in the list')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /XNEW/ })).toBeNull();
  });

  it('the Admin card shows all, auto-read or manual funds; the Manual tab never has Refresh', () => {
    vi.stubGlobal('fetch', vi.fn());
    render(
      <FundDetailsCard
        rows={[
          { symbol: 'XAAA.TO', status: 'ok', data: { ...FILLED, autoFields: ['merPct', 'geographicAllocation'] } },
          { symbol: 'VBBB', status: 'no_reader', data: FILLED },
        ]}
      />
    );
    expect(screen.getByRole('button', { name: 'Refresh XAAA' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh VBBB' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Manual' }));
    expect(screen.queryByRole('link', { name: 'XAAA' })).toBeNull();
    expect(screen.getByRole('link', { name: 'VBBB' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Refresh all' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Refresh/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Auto-read' }));
    expect(screen.getByRole('button', { name: 'Refresh all' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'XAAA' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'VBBB' })).toBeNull();
  });

  it('a fund read partly automatically is both auto-read and manual, and says which values are which', () => {
    vi.stubGlobal('fetch', vi.fn());
    const row = { symbol: 'GAAA.TO', status: 'ok', data: { ...FILLED, dividendFrequency: 'Monthly', autoFields: ['merPct', 'dividendFrequency'] } };
    expect(valueSources(row)).toEqual({ auto: ['MER', 'Payout'], typed: ['Countries'] });
    expect(tagsOf(row).map((tag) => tag.label)).toEqual(['Auto', 'Manual']);
    expect(tagsOf({ ...row, data: { ...row.data, autoFields: ['merPct', 'dividendFrequency', 'geographicAllocation'] } }).map((tag) => tag.label)).toEqual(['Auto']);
    render(<FundDetailsCard rows={[{ ...row, source_label: 'Made-up file' }]} />);
    // All: both tags, and every value
    expect(screen.getByText('Auto', { selector: 'li span' })).toBeInTheDocument();
    expect(screen.getByText('Manual', { selector: 'li span' })).toBeInTheDocument();
    expect(screen.getByText('Auto: MER, Payout')).toBeInTheDocument();
    expect(screen.getByText('Manual: Countries')).toBeInTheDocument();
    expect(screen.getByText('1 fund · 1 auto-read · 1 manual (1 both)')).toBeInTheDocument();
    // Auto-read: no tags, only what is fetched, and Refresh
    fireEvent.click(screen.getByRole('button', { name: 'Auto-read' }));
    expect(screen.getByRole('link', { name: 'GAAA' })).toBeInTheDocument();
    expect(screen.queryByText('Manual', { selector: 'li span' })).toBeNull();
    expect(screen.getByText('Auto: MER, Payout')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Refresh GAAA' })).toBeInTheDocument();
    // Manual: no tags, only what is typed in, no Refresh
    fireEvent.click(screen.getByRole('button', { name: 'Manual' }));
    expect(screen.getByRole('link', { name: 'GAAA' })).toBeInTheDocument();
    expect(screen.queryByText('Auto', { selector: 'li span' })).toBeNull();
    expect(screen.getByText('Manual: Countries')).toBeInTheDocument();
    expect(screen.queryByText(/Made-up file/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh GAAA' })).toBeNull();

    // A fund no reader covers: its old note shows in no tab
    const typedRow = { symbol: 'VDDD', status: 'no_reader', source_label: 'Typed in earlier', data: FILLED };
    for (const tab of ['all', 'auto', 'manual']) expect(sourceOf(typedRow, tab)).toBeNull();
    expect(sourceOf({ ...row, source_label: 'Made-up file' }, 'auto')).toBe('Made-up file');
    expect(sourceOf({ ...row, source_label: 'Made-up file' }, 'manual')).toBeNull();
  });
});
