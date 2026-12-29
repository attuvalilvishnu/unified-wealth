import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bareTicker,
  parseIsharesCsv,
  parseNport,
  plainName,
  sectorName,
  withSectors,
} from '@/lib/market/fundHoldings';
import { SectorStocks } from '@/components/analyse/SectorStocks';
import { CommonStocks } from '@/components/analyse/CommonStocks';
import { GroupStocks } from '@/components/holdings/GroupStocks';
import { SectorPieChart } from '@/components/charts/SectorPieChart';
import { regionOf } from '@/lib/market/regions';
import { holdingLabel } from '@/lib/market/holdingLabel';
import { commonHoldings } from '@/lib/market/commonHoldings';
import { clearHoldingsLoads } from '@/lib/market/holdingsLoader';
import { FullHoldingsList } from '@/components/holdings/FullHoldingsList';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  vi.unstubAllGlobals();
  clearHoldingsLoads();
});

// A made-up fund of funds file: what it holds, then everything under it
const ISHARES = `\uFEFFFund Holdings as of,"Dec 28, 2026"
 
Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Location,Exchange,Currency
"AAA","FUND A","Other","Equity","1,000.00","60.00","Canada","Toronto Stock Exchange","CAD"
"BBB","FUND B","Other","Equity","600.00","40.00","United States","NYSE Arca","USD"
 
Fund Holdings as of,"Dec 28, 2026"
 
Ticker,Name,Sector,Asset Class,Market Value,Weight (%),Location,Exchange,Currency
"XYZ","XYZ CORP","Information Technology","Equity","500.00","5.50","United States","NASDAQ","USD"
"RCI.B","MAPLE CO CLASS B","Communication","Equity","300.00","3.25","Canada","Toronto Stock Exchange","CAD"
"CAD","CAD CASH","Cash and/or Derivatives","Cash","10.00","0.10","Canada","-","CAD"
`;

const NPORT = `<edgarSubmission><formData><genInfo><repPdDate>2026-08-31</repPdDate></genInfo><invstOrSecs>
<invstOrSec><name>Big &amp; Co</name><title>Big Co</title><pctVal>4.5</pctVal><invCountry>US</invCountry></invstOrSec>
<invstOrSec><name>Small Inc</name><title>Small</title><pctVal>9.1</pctVal><invCountry>US</invCountry></invstOrSec>
</invstOrSecs></formData></edgarSubmission>`;

describe('fund holdings files', () => {
  it('reads a ticker plain', () => {
    expect(bareTicker('XEQT.TO')).toBe('XEQT');
    expect(bareTicker('vfv')).toBe('VFV');
    expect(bareTicker('SCHD')).toBe('SCHD');
  });

  it('reads an iShares file: the funds it holds, then every stock under them', () => {
    const { asOf, tables } = parseIsharesCsv(ISHARES);
    expect(asOf).toBe('2026-12-28');
    expect(tables[0].map((r) => r.symbol)).toEqual(['AAA', 'BBB']);
    expect(tables[1][0]).toMatchObject({ symbol: 'XYZ', weightPct: 5.5, link: 'XYZ' });
    // A TSX class share opens its TSX page; cash opens nothing
    expect(tables[1][1].link).toBe('RCI-B.TO');
    expect(tables[1][2].link).toBeNull();
  });

  it('reads an SEC holdings report, biggest first', () => {
    const { asOf, holdings } = parseNport(NPORT);
    expect(asOf).toBe('2026-08-31');
    expect(holdings.map((h) => h.name)).toEqual(['Small Inc', 'Big & Co']);
  });
});

describe('every holding, on request', () => {
  const many = Array.from({ length: 250 }, (_, i) => ({
    symbol: `S${i}`,
    name: `Stock ${i}`,
    link: i === 5 ? 'S5' : null,
    weightPct: 1,
  }));

  it('loads only when asked, keeps the newer top rows and adds the other stocks 10 at a time', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        source: 'Fund Co',
        sourceUrl: 'https://example.com',
        asOf: '2026-12-28',
        holdings: many,
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const onOpen = vi.fn();
    // The page's top rows, from newer data: matched by ticker (S3.TO is S3) or by name
    const topRows = [
      { symbol: 'S0', name: 'Stock 0' },
      { symbol: 'S1', name: 'Stock 1', weightPct: 4.5 },
      { symbol: 'S2', name: 'Stock 2' },
      { symbol: 'S3.TO', name: 'Another name' },
      { symbol: 'NEW', name: 'Stock 4 Inc' },
    ];
    const list = (query = '') => (
      <FullHoldingsList symbol="ABC.TO" topRows={topRows} onOpen={onOpen} query={query} />
    );
    const { rerender } = render(list());
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    expect(await screen.findByText(/full list of all 250 holdings/)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringMatching(/^\/api\/instruments\/ABC.TO\/holdings(\?|$)/),
    );
    expect(onOpen).toHaveBeenCalledWith(true);
    // Only the 10 after the 5 already shown, numbered on from them; the top rows stay as they are
    const items = screen.getAllByRole('listitem');
    expect(items).toHaveLength(10);
    expect(items[0]).toHaveTextContent(/^6/);
    expect(screen.queryByText('Stock 0')).toBeNull();
    expect(screen.queryByText('Stock 4')).toBeNull();
    expect(screen.getByText(/The top 5 are the latest/)).toBeInTheDocument();
    expect(screen.getByText('15 of 250')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /S5/ })).toHaveAttribute('href', '/positions/S5');
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    // The page's search box sends its text: the matches show here
    rerender(list('Stock 249'));
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText(/1 holding matches/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent(/^250/);
    // A stock among the newer top rows shows their weight and place, not the full list's
    rerender(list('Stock 1'));
    const first = screen.getAllByRole('listitem')[0];
    expect(first).toHaveTextContent(/^2/);
    expect(first).toHaveTextContent('4.50%');
    rerender(list(''));
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(onOpen).toHaveBeenLastCalledWith(false);
    expect(screen.getByRole('button', { name: 'Show 10 more' })).toBeInTheDocument();
  });

  it('loads the list for a search without opening it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ source: 'Fund Co', sourceUrl: 'https://example.com', holdings: many }),
      })),
    );
    const { rerender } = render(<FullHoldingsList symbol="ABC.TO" query="Stock 12" />);
    expect(screen.getByRole('status')).toHaveTextContent('Searching every holding');
    expect(await screen.findByText(/holdings match/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
    // Clearing the search goes back to the button; the list opens only when asked
    rerender(<FullHoldingsList symbol="ABC.TO" query="" />);
    expect(screen.getByRole('button', { name: 'Show 10 more' })).toBeInTheDocument();
    expect(screen.queryAllByRole('listitem')).toHaveLength(0);
  });

  it('says so when the fund company does not publish the list, and lets the page show its top 10', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ error: 'The full list is not available for this fund.' }),
      })),
    );
    const onUnavailable = vi.fn();
    render(<FullHoldingsList symbol="ABC.TO" onUnavailable={onUnavailable} />);
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    expect(await screen.findByRole('status')).toHaveTextContent('not available');
    expect(onUnavailable).toHaveBeenCalled();
  });
});

describe('sectors for funds whose lists give none', () => {
  it('names sectors as the app does, and matches the same company across sources', () => {
    expect(sectorName('Communication')).toBe('Communication Services');
    expect(sectorName('Cash and/or Derivatives')).toBeNull();
    expect(plainName('Hershey Co/The')).toBe(plainName('HERSHEY'));
    expect(plainName("Macy's Inc")).toBe(plainName('MACYS'));
  });

  it("fills a missing sector from iShares' list, by ticker, name or a cut name", async () => {
    const file = ISHARES.replace('"MAPLE CO CLASS B"', '"LONGNAMEDCOMPANY"');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, text: async () => file })),
    );
    const rows = await withSectors([
      { symbol: 'XYZ', link: 'XYZ', name: 'Whatever', sector: null, weightPct: 2 },
      { symbol: null, link: null, name: 'Xyz Corp', sector: null, weightPct: 1 },
      { symbol: null, link: null, name: 'Longnamedcompany Inc', sector: null, weightPct: 1 },
      { symbol: null, link: null, name: 'Unknown Co', sector: null, weightPct: 1 },
    ]);
    expect(rows.map((r) => r.sector)).toEqual([
      'Information Technology',
      'Information Technology',
      'Communication Services',
      null,
    ]);
  });
});

describe('a sector opened on the compare page', () => {
  it("lists each fund's stocks in it, biggest first", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) =>
        String(url).includes('AAA')
          ? {
              ok: true,
              json: async () => ({
                holdings: [
                  { symbol: 'S1', link: 'S1', name: 'One', sector: 'Energy', weightPct: 1 },
                  { symbol: 'S2', link: null, name: 'Two', sector: 'Energy', weightPct: 3 },
                  { symbol: 'S3', link: null, name: 'Three', sector: 'Financials', weightPct: 5 },
                ],
              }),
            }
          : { ok: false, json: async () => ({}) },
      ),
    );
    render(
      <SectorStocks
        sector="Energy"
        instruments={[
          { symbol: 'AAA', displaySymbol: 'AAA' },
          { symbol: 'BBB', displaySymbol: 'BBB' },
        ]}
      />,
    );
    expect(await screen.findByText(/2 stocks · 4.0% of it/)).toBeInTheDocument();
    const names = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(names[0]).toContain('S2');
    expect(screen.getByRole('link', { name: /S1/ })).toHaveAttribute('href', '/positions/S1');
    expect(await screen.findByText(/cannot be shown/)).toBeInTheDocument();
  });
});

describe('a sector opened for two funds that share stocks', () => {
  it('shows the stocks in both first, with each fund’s weight side by side', async () => {
    const lists = {
      AAA: [
        { symbol: 'S1', link: 'S1', name: 'One', sector: 'Energy', weightPct: 2 },
        { symbol: 'S2', link: null, name: 'Two', sector: 'Energy', weightPct: 3 },
        { symbol: 'S3', link: 'S3', name: 'Three', sector: 'Financials', weightPct: 5 },
      ],
      BBB: [
        { symbol: 'S1', link: 'S1', name: 'One', sector: 'Energy', weightPct: 4.5 },
        { symbol: 'S3', link: 'S3', name: 'Three', sector: 'Financials', weightPct: 1 },
      ],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => ({
        ok: true,
        json: async () => ({ holdings: lists[String(url).includes('AAA') ? 'AAA' : 'BBB'] }),
      })),
    );
    render(
      <SectorStocks
        sector="Energy"
        instruments={[
          { symbol: 'AAA', displaySymbol: 'AAA' },
          { symbol: 'BBB', displaySymbol: 'BBB' },
        ]}
      />,
    );
    const common = await screen.findByLabelText('Energy stocks held by both');
    expect(common).toHaveTextContent('1 stock · 2.0% in common');
    const row = screen.getByRole('row', { name: /One/ });
    expect(row).toHaveTextContent('2.00%');
    expect(row).toHaveTextContent('4.50%');
    // Only this sector's: S3 (Financials) is in both funds but not here
    expect(screen.queryByRole('row', { name: /Three/ })).toBeNull();
  });
});

describe('a sector with many stocks', () => {
  it('shows 10, then 10 more each time, and back to 10', async () => {
    const holdings = Array.from({ length: 25 }, (_, i) => ({
      symbol: `S${i}`,
      link: null,
      name: `Stock ${i}`,
      sector: 'Energy',
      weightPct: 25 - i,
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ holdings }) })),
    );
    render(
      <SectorStocks sector="Energy" instruments={[{ symbol: 'MANY', displaySymbol: 'MANY' }]} />,
    );
    expect(await screen.findByText('10 of 25')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
    fireEvent.click(screen.getByRole('button', { name: 'Show 10 more' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(20);
    fireEvent.click(screen.getByRole('button', { name: 'Show 5 more' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(25);
    expect(screen.queryByRole('button', { name: /more/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(10);
  });
});

describe('stocks in common', () => {
  const a = [
    { symbol: 'XYZ', link: 'XYZ', name: 'XYZ CORP', weightPct: 4 },
    { symbol: null, link: null, name: 'Maple Co', weightPct: 2 },
    { symbol: 'CAD', link: null, name: 'CAD CASH', sector: 'Cash', weightPct: 1 },
    { symbol: 'ONLY', link: 'ONLY', name: 'Only Here', weightPct: 3 },
  ];
  const b = [
    { symbol: 'XYZ', link: 'XYZ', name: 'Xyz Corporation', weightPct: 1 },
    { symbol: null, link: null, name: 'MAPLE CO', weightPct: 5 },
    { symbol: 'CAD', link: null, name: 'CAD CASH', sector: 'Cash', weightPct: 2 },
  ];

  it('matches by ticker, else by name, leaves cash out and adds up the overlap', () => {
    const { rows, overlapPct } = commonHoldings([
      { symbol: 'A', holdings: a },
      { symbol: 'B', holdings: b },
    ]);
    expect(rows.map((r) => r.symbol || r.name)).toEqual(['Maple Co', 'XYZ']);
    expect(rows[1].weights).toEqual({ A: 4, B: 1 });
    expect(overlapPct).toBe(3);
  });

  it("shows the shared stocks with each fund's weight", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => ({
        ok: true,
        json: async () => ({ holdings: String(url).includes('/A/') ? a : b }),
      })),
    );
    render(
      <CommonStocks
        instruments={[
          { symbol: 'A', displaySymbol: 'A' },
          { symbol: 'B', displaySymbol: 'B' },
        ]}
      />,
    );
    expect(await screen.findByText(/overlap/)).toHaveTextContent(
      '2 stocks are in both · 3.0% overlap',
    );
    expect(screen.getByRole('link', { name: /XYZ/ })).toHaveAttribute('href', '/positions/XYZ');
    expect(screen.getAllByRole('row')).toHaveLength(3);
  });
});

describe('a sector or region opened on a fund page', () => {
  it('puts countries in the regions the page shows', () => {
    expect(regionOf('US')).toBe('United States');
    expect(regionOf('United Kingdom')).toBe('Europe & UK');
    expect(regionOf('Japan')).toBe('Asia-Pacific & Japan');
    expect(regionOf('Taiwan')).toBe('Emerging Markets');
    expect(regionOf('-')).toBeNull();
  });

  it("opens a sector's holdings from the chart's row", () => {
    const onSelect = vi.fn();
    render(
      <SectorPieChart
        sectors={[
          { name: 'Energy', weightPct: 60 },
          { name: 'Financials', weightPct: 40 },
        ]}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Energy/ }));
    expect(onSelect).toHaveBeenCalledWith('Energy');
    // A slice of the ring does the same (the second layer of circles is the slices)
    const slices = screen
      .getByRole('img', { name: 'Sector breakdown pie chart' })
      .querySelectorAll('circle');
    fireEvent.click(slices[slices.length - 1]);
    expect(onSelect).toHaveBeenLastCalledWith('Financials');
  });

  it('lists the holdings in a region, biggest first, without cash', async () => {
    const holdings = [
      {
        symbol: 'RY',
        link: 'RY.TO',
        name: 'Bank',
        sector: 'Financials',
        country: 'Canada',
        weightPct: 2,
      },
      {
        symbol: 'XYZ',
        link: 'XYZ',
        name: 'Xyz',
        sector: 'Energy',
        country: 'United States',
        weightPct: 3,
      },
      {
        symbol: 'ABC',
        link: null,
        name: 'Abc',
        sector: 'Energy',
        country: 'United States',
        weightPct: 5,
      },
      {
        symbol: 'USD',
        link: null,
        name: 'USD CASH',
        sector: 'Cash',
        country: 'United States',
        weightPct: 1,
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ source: 'Fund Co', holdings }) })),
    );
    const onClose = vi.fn();
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<GroupStocks symbol="F" kind="region" name="United States" onClose={onClose} />);
    // Brought into view when opened
    expect(scroll).toHaveBeenCalled();
    expect(await screen.findByText(/2 holdings · 8.0% of the fund/)).toBeInTheDocument();
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)[0]).toContain('ABC');
    fireEvent.click(screen.getByRole('button', { name: 'Close United States' }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe('number codes', () => {
  it('shows a stock listed by number (Asian markets) by its name', () => {
    expect(holdingLabel({ symbol: '000660', name: 'SK HYNIX' })).toEqual({
      title: 'SK Hynix',
      name: null,
    });
    expect(holdingLabel({ symbol: 'AAPL', name: 'APPLE' })).toEqual({
      title: 'AAPL',
      name: 'Apple',
    });
    expect(holdingLabel({ symbol: null, name: 'Big Co' })).toEqual({ title: 'Big Co', name: null });
  });
});

describe('Links for stocks listed outside North America', () => {
  it('builds the app page symbol from the exchange a stock trades on', async () => {
    const { exchangeLink } = await import('@/lib/market/fundHoldings');
    expect(exchangeLink('005930', 'Korea Exchange (Stock Market)')).toBe('005930.KS');
    expect(exchangeLink('SAP', 'Xetra')).toBe('SAP.DE');
    expect(exchangeLink('700', 'Hong Kong Exchanges And Clearing Ltd')).toBe('0700.HK');
    expect(exchangeLink('NOVO B', 'Omx Nordic Exchange Copenhagen A/S')).toBe('NOVO-B.CO');
    expect(exchangeLink('RR.', 'London Stock Exchange')).toBe('RR.L');
    expect(exchangeLink('DELTA.R', 'Stock Exchange Of Thailand')).toBe('DELTA.BK');
    expect(exchangeLink('BRK B', 'New York Stock Exchange Inc.')).toBe('BRK-B');
    expect(exchangeLink('CHKP', 'NASDAQ')).toBe('CHKP');
    expect(exchangeLink('BEP.UN', 'Toronto Stock Exchange')).toBe('BEP-UN.TO');
    expect(exchangeLink('534091', 'Bse Ltd')).toBeNull();
    expect(exchangeLink('-', 'Xetra')).toBeNull();
  });

  it('links the twins named in the lowest-fee note', async () => {
    const { CheapestTwinNote } = await import('@/components/common/CheaperTwinNote');
    render(
      <CheapestTwinNote
        symbol="XEQT.TO"
        cheapest={{
          group: 'all-stock mix',
          close: true,
          merPct: 0.2,
          twins: ['VEQT', 'ZEQT'],
          twinSymbols: ['VEQT.TO', 'ZEQT.TO'],
        }}
      />,
    );
    expect(screen.getByRole('link', { name: 'VEQT' })).toHaveAttribute(
      'href',
      '/positions/VEQT.TO',
    );
    expect(screen.getByRole('link', { name: 'ZEQT' })).toHaveAttribute(
      'href',
      '/positions/ZEQT.TO',
    );
  });
});

describe('readableName', () => {
  it('writes names in capitals as people write them, keeping tickers and initials', async () => {
    const { readableName } = await import('@/lib/market/holdingLabel');
    expect(readableName('BANK OF MONTREAL', 'BMO')).toBe('Bank of Montreal');
    expect(readableName('ASML HOLDING', 'ASML')).toBe('ASML Holding');
    expect(readableName('BHP GROUP LTD', 'BHP')).toBe('BHP Group Ltd');
    expect(readableName('AT&T INC', 'T')).toBe('AT&T Inc');
    expect(readableName('Coca-Cola Co/The', 'KO')).toBe('Coca-Cola Co');
    expect(readableName('Shopify Inc.', 'SHOP')).toBe('Shopify Inc.');
  });
});
