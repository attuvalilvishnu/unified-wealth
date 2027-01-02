import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/lib/push/sendPush', () => ({ sendPushToUser: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/lib/market/instrumentMarketData', () => ({
  fetchInstrumentMarketData: vi.fn().mockResolvedValue({ fundamentals: { topHoldings: [] } }),
}));

import { readVanguard, readVanguardPage, vanguardNumberOf, vanguardPageIn } from '@/lib/market/fundReaders/vanguard';
import { readFollow } from '@/lib/market/fundReaders/follow';
import { readGlobalXFacts, readGlobalXMix } from '@/lib/market/fundReaders/globalx';
import { readEvolveFacts, readEvolvePage } from '@/lib/market/fundReaders/evolve';
import { holdingLabel, shownTicker } from '@/lib/market/holdingLabel';
import { canEdit } from '@/components/admin/FundDetailsCard';
import { refreshFund } from '@/lib/market/fundDetails';
import { regularDividendYield } from '@/lib/market/dividendFrequency';

// Made-up pages, files and funds (the shapes of the real ones)
const vanguardPage = (portId, { allocation = true } = {}) => `<html><head>
<script type="application/ld+json" id="financial-product-json-ld">${JSON.stringify({
  '@type': 'InvestmentFund',
  name: 'Made Up Dividend ETF',
  description: 'Vanguard Made Up Dividend ETF seeks to track an index of Canadian dividend payers &#38; more.',
  identifier: [
    { '@type': 'PropertyValue', name: 'ISIN', value: 'CA0000000000' },
    { '@type': 'PropertyValue', name: 'PortId', value: portId },
  ],
})}</script></head><body>
<h2>Fund facts</h2><dl><dt>Inception date</dt><dd>Nov 02 2012</dd><dt>Management Fee</dt><dd>0.20%</dd>
<dt>Management Expense Ratio (MER)</dt><dd>0.22%</dd><dt>Distribution frequency</dt><dd>Monthly</dd></dl>
<h2>Performance</h2>
${
  allocation
    ? `<h3>Market allocation</h3><p>As at Nov 30 2026</p><table><tr><th>Country</th><th>Region</th><th>Fund</th><th>Benchmark</th><th>Variance +/-</th></tr>
<tr><td>United States of America</td><td>North America</td><td>60.00%</td><td>— Not available</td><td>— Not available</td></tr>
<tr><td>Canada</td><td>North America</td><td>30.00%</td><td>— Not available</td><td>— Not available</td></tr>
<tr><td>Republic Of Korea</td><td>Pacific</td><td>6.00%</td><td>— Not available</td><td>— Not available</td></tr>
</table><a>Download</a>`
    : ''
}</body></html>`;

describe('the Vanguard Canada reader', () => {
  it('finds a Canadian fund number, and none for a US fund', () => {
    expect(vanguardNumberOf('VDY.TO')).toBe('9560');
    expect(vanguardNumberOf('VOO')).toBeNull();
    expect(vanguardNumberOf('MADEUP.TO')).toBeNull();
  });

  it("finds the fund's page in the sitemap by its number", () => {
    const sitemap =
      '<urlset><url><loc>https://www.vanguard.ca/en/product/etf/equity/9560/made-up-dividend-etf</loc></url>' +
      '<url><loc>https://www.vanguard.ca/en/product/etf/asset-allocation/9692/made-up-portfolio</loc></url></urlset>';
    expect(vanguardPageIn(sitemap, '9692')).toBe('https://www.vanguard.ca/en/product/etf/asset-allocation/9692/made-up-portfolio');
    expect(vanguardPageIn(sitemap, '1234')).toBeNull();
  });

  it('reads the fees, payout, description and countries, the rest of the fund as Other', () => {
    const page = readVanguardPage(vanguardPage('9560'), '9560');
    expect(page.managementFeePct).toBe(0.2);
    expect(page.merPct).toBe(0.22);
    expect(page.dividendFrequency).toBe('Monthly');
    expect(page.description).toBe('Vanguard Made Up Dividend ETF seeks to track an index of Canadian dividend payers & more.');
    // Vanguard's country names become the app's
    expect(page.geographicAllocation).toEqual([
      { name: 'United States', weightPct: 60 },
      { name: 'Canada', weightPct: 30 },
      { name: 'Korea (South)', weightPct: 6 },
      { name: 'Other', weightPct: 4 },
    ]);
    expect(page.asOf).toBe('2026-11-30');
  });

  it("refuses another fund's page", () => {
    expect(() => readVanguardPage(vanguardPage('9999'), '9560')).toThrow(/isn't this fund's/);
  });

  it('reads one fund through the sitemap and its page', async () => {
    const fetchTextImpl = vi.fn(async (url) =>
      url.endsWith('sitemap.xml')
        ? '<loc>https://www.vanguard.ca/en/product/etf/equity/9560/made-up-dividend-etf</loc>'
        : vanguardPage('9560')
    );
    const read = await readVanguard({ symbol: 'VDY.TO' }, { fetchTextImpl });
    expect(read.sourceLabel).toBe('Vanguard Canada fund page');
    expect(read.sourceDate).toBe('2026-11-30');
    expect(read.checks.weightSum).toBe(96);
    expect(read.values.managementFeePct).toBe(0.2);
  });
});

describe('a fund that holds one stock', () => {
  it("takes the stock's country from its company profile", async () => {
    const market = vi.fn(async (symbol) =>
      symbol === 'MADE.NE'
        ? { fundamentals: { topHoldings: [{ symbol: 'NVDA', name: 'NVIDIA Corp', weightPct: 120.5 }] } }
        : { fundamentals: { quoteType: 'EQUITY', country: 'United States' } }
    );
    const read = await readFollow({ symbol: 'MADE.NE' }, { getRow: async () => null, market });
    expect(read.values.geographicAllocation).toEqual([{ name: 'United States', weightPct: 100 }]);
    expect(read.sourceLabel).toMatch(/Holds NVDA \(NVIDIA Corp\) only/);
  });

  it('does not follow a holding that is not a stock', async () => {
    const market = vi.fn(async (symbol) =>
      symbol === 'MADE.NE'
        ? { fundamentals: { topHoldings: [{ symbol: 'FUND', name: 'A fund', weightPct: 99 }] } }
        : { fundamentals: { quoteType: 'ETF', country: 'United States' } }
    );
    expect(await readFollow({ symbol: 'MADE.NE' }, { getRow: async () => null, market })).toBeNull();
  });
});

describe('the Global X investment mix', () => {
  const facts = (mix, invests = 'high interest deposit accounts with Canadian banks') =>
    [
      'Ticker symbol: CASH',
      'Management expense ratio (MER): 0.11%',
      'Distributions: Monthly',
      'What does the ETF invest in?',
      `The ETF seeks monthly income by investing primarily in ${invests}.`,
      'The charts below give you a snapshot.',
      'Top 10 investments (June 30, 2026)',
      '1. Made Up Bank Cash Account 60.0%',
      '2. Another Bank Cash Account 40.0%',
      'Total number of investments: 2',
      'Investment mix (June 30, 2026)',
      mix,
      'How risky is it?',
    ].join('\n');

  it('reads the sectors, leaving out other assets less liabilities', () => {
    const mix = readGlobalXMix(facts('Asset & Sector Mix 100.3% Cash and Cash Equivalents -0.3% Other Assets less Liabilities'));
    expect(mix.sectors).toEqual([{ name: 'Cash and Cash Equivalents', weightPct: 100.3 }]);
    expect(mix.countries).toBeNull();
  });

  it('a cash fund investing with Canadian banks is Canada; other funds need a country mix', () => {
    const cash = readGlobalXFacts(facts('Asset & Sector Mix 100.3% Cash and Cash Equivalents'), 'CASH.TO');
    expect(cash.values.geographicAllocation).toEqual([{ name: 'Canada', weightPct: 100 }]);
    const stocks = readGlobalXFacts(facts('Sector Mix 60.0% Financials 40.0% Energy', 'Canadian stocks'), 'CASH.TO');
    expect(stocks.values.sectorAllocation).toHaveLength(2);
    expect(stocks.values.geographicAllocation).toBeNull();
  });
});

describe('the Evolve fund page and ETF Facts', () => {
  it('reads the description, payout and ETF Facts link from the page', () => {
    const html = `<div><h3>Fund Description</h3><p>Made-up portfolio of dividend ETFs.</p><h3>Fund Details</h3>
      <p>Distribution Frequency Monthly</p>
      <a href="https://evolve-cdn.example/ETF_Facts_MADE_EN.pdf">ETF Facts</a></div>`;
    expect(readEvolvePage(html, 'MADE.TO')).toEqual({
      description: 'Made-up portfolio of dividend ETFs.',
      dividendFrequency: 'Monthly',
      factsUrl: 'https://evolve-cdn.example/ETF_Facts_MADE_EN.pdf',
    });
  });

  it("reads the fee from the ETF Facts, a new fund's MER being not yet out", () => {
    const text = 'Ticker symbol: MADE The annual management fee is 0.20% of the fund. The MER is not available because this ETF is new.';
    expect(readEvolveFacts(text, 'MADE.TO')).toEqual({ managementFeePct: 0.2, merPct: null });
    expect(() => readEvolveFacts(text, 'OTHER.TO')).toThrow(/isn't this fund's/);
  });
});

describe('number codes in holding lists', () => {
  it('shows the name for a number code, with or without its market', () => {
    expect(shownTicker({ symbol: '00939' })).toBeNull();
    expect(shownTicker({ symbol: '2603.TW' })).toBeNull();
    expect(shownTicker({ symbol: 'PETR4' })).toBe('PETR4');
    expect(holdingLabel({ symbol: '2603.TW', name: 'Evergreen Marine Corp (Taiwan) Ltd' })).toEqual({
      title: 'Evergreen Marine Corp (Taiwan) Ltd',
      name: null,
    });
  });
});

describe('Edit in the admin list', () => {
  it('shows for a fund with hand-entered values, not for one read automatically', () => {
    expect(canEdit({ status: 'no_reader', data: {} })).toBe(true);
    expect(canEdit({ status: 'ok', data: { merPct: 0.2, autoFields: ['merPct'] } })).toBe(false);
    expect(canEdit({ status: 'ok', data: { merPct: 0.2, description: 'typed', autoFields: ['merPct'] } })).toBe(true);
  });
});

describe('a fund new to the table', () => {
  const fakeAdmin = (rows = []) => {
    const table = new Map(rows.map((r) => [r.symbol, r]));
    return {
      table,
      from: () => ({
        select: () => ({ eq: (_c, symbol) => ({ maybeSingle: async () => ({ data: table.get(symbol) || null, error: null }) }) }),
        upsert: async (row) => {
          table.set(row.symbol, row);
          return { error: null };
        },
      }),
    };
  };

  it("finds its reader from Yahoo's name for the fund company when its own name doesn't say", async () => {
    const admin = fakeAdmin();
    const market = vi.fn().mockResolvedValue({ fundamentals: { issuer: 'Evolve Funds Group Inc.', topHoldings: [] } });
    const evolve = vi.fn().mockResolvedValue({ values: { managementFeePct: 0.2 }, checks: {}, sourceLabel: 'Evolve', sourceDate: '2027-01-01' });
    const next = await refreshFund(admin, { symbol: 'MADE.TO', data: {} }, { issuerName: 'Made Up Dividend Portfolio', market, readers: { evolve } });
    expect(evolve).toHaveBeenCalledTimes(1);
    expect(next.issuer).toBe('evolve');
    expect(next.data.issuer).toBe('Evolve Funds Group Inc.');
  });

  it('follows first, then adds what its company page gives that following does not', async () => {
    const admin = fakeAdmin();
    const follow = vi.fn().mockResolvedValue({
      values: { geographicAllocation: [{ name: 'United States', weightPct: 100 }], underlyingEtfs: [{ symbol: 'VOO', weightPct: 100 }] },
      checks: {},
      sourceLabel: 'Follows VOO, from SEC filings',
      sourceDate: '2026-09-30',
    });
    const vanguard = vi.fn().mockResolvedValue({
      values: { managementFeePct: 0.08, geographicAllocation: [{ name: 'Canada', weightPct: 100 }] },
      checks: {},
      sourceLabel: 'Vanguard Canada fund page',
    });
    const next = await refreshFund(admin, { symbol: 'VFV.TO', data: {} }, { issuerName: 'Vanguard', readers: { follow, vanguard } });
    expect(next.issuer).toBe('follow');
    expect(next.data.managementFeePct).toBe(0.08);
    // Following's countries stand; the page only adds what following lacks
    expect(next.data.geographicAllocation).toEqual([{ name: 'United States', weightPct: 100 }]);
    expect(next.source_label).toBe('Follows VOO, from SEC filings; and the Vanguard Canada fund page');
  });
});

describe("a new fund's yield", () => {
  it('needs how often it pays when it has paid once', () => {
    const paid = [{ date: '2026-12-30', amount: 0.036 }];
    const now = Date.parse('2027-01-02T12:00:00Z');
    expect(regularDividendYield(paid, 9.73, now)).toBeNull();
    expect(regularDividendYield(paid, 9.73, now, 'Monthly')).toBeCloseTo(4.44, 2);
  });
});
