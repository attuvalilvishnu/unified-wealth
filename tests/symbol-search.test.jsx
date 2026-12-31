import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));

afterEach(() => vi.restoreAllMocks());

const yahoo = (quotes) => ({ ok: true, json: async () => ({ quotes }) });

it('keeps US and Canadian stocks and funds, drops other listings and unnamed rows', async () => {
  const { searchSymbols } = await import('@/lib/market/symbolSearch');
  const fetchImpl = vi.fn(async () =>
    yahoo([
      { symbol: 'SHOP', quoteType: 'EQUITY', longname: 'Shopify Inc.', exchDisp: 'NASDAQ' },
      { symbol: 'SHOP.TO', quoteType: 'EQUITY', shortname: 'SHOPIFY INC', exchDisp: 'Toronto' },
      { symbol: '307.DE', quoteType: 'EQUITY', shortname: 'Shopify Inc.' },
      { symbol: 'SHOPX=F', quoteType: 'FUTURE', shortname: 'Shopify futures' },
      { symbol: 'ZZFUND', quoteType: 'MUTUALFUND' },
    ]),
  );
  const out = await searchSymbols('shopi-test', { fetchImpl });
  expect(out.map((r) => r.symbol)).toEqual(['SHOP', 'SHOP.TO']);
  expect(out[0]).toEqual({
    symbol: 'SHOP',
    name: 'Shopify Inc.',
    exchange: 'NASDAQ',
    type: 'Stock',
  });
  // Kept: a second ask for the same words doesn't call Yahoo again.
  await searchSymbols('SHOPI-TEST', { fetchImpl });
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  expect(await searchSymbols('down-test', { fetchImpl: async () => ({ ok: false }) })).toBeNull();
});

function mockApi(results) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url).startsWith('/api/portfolio')) {
      return new Response(
        JSON.stringify({
          holdings: [
            { ticker: 'XEQT.TO', securityName: 'iShares Core Equity ETF', marketValue: 100 },
          ],
        }),
      );
    }
    if (String(url).startsWith('/api/instruments/search')) {
      return results === 'down'
        ? new Response('{}', { status: 502 })
        : new Response(JSON.stringify({ results }));
    }
    return new Response('{}', { status: 404 });
  });
}

async function typeIn(text) {
  const { SymbolSearchModal } = await import('@/components/layout/SymbolSearchModal');
  render(<SymbolSearchModal open onClose={() => {}} />);
  await screen.findByText('iShares Core Equity ETF');
  fireEvent.change(screen.getByLabelText('Search symbol'), { target: { value: text } });
}

it('finds a stock by part of its name', async () => {
  mockApi([{ symbol: 'AAPL', name: 'Apple Inc.', exchange: 'NASDAQ', type: 'Stock' }]);
  await typeIn('appl');
  expect(await screen.findByText('Apple Inc.')).toBeTruthy();
  expect(screen.getAllByText('AAPL').length).toBeGreaterThan(0);
  expect(screen.queryByText('Lookup symbol')).toBeNull();
});

it('says nothing was found instead of offering made-up symbols', async () => {
  mockApi([]);
  await typeIn('texstss');
  expect(await screen.findByText(/No stock or fund found for “texstss”/)).toBeTruthy();
  expect(screen.queryByText('TEXSTSS')).toBeNull();
});

it('still matches holdings by part of the name, without repeating them from the search', async () => {
  mockApi([{ symbol: 'XEQT.TO', name: 'iShares Core Equity ETF Portfolio', exchange: 'Toronto' }]);
  await typeIn('core equ');
  await waitFor(() => expect(screen.queryByText(/Searching/)).toBeNull());
  expect(screen.getByText('Matching holdings')).toBeTruthy();
  expect(screen.queryByText('Stocks and funds')).toBeNull();
});

it('takes the symbol as typed only when the search is down', async () => {
  mockApi('down');
  await typeIn('abcd');
  expect(await screen.findByText('Lookup symbol')).toBeTruthy();
  expect(screen.getAllByText('ABCD').length).toBeGreaterThan(0);
});

it('Enter before the search answers takes the symbol as typed', async () => {
  const push = vi.fn();
  vi.doMock('next/navigation', () => ({ useRouter: () => ({ push }) }));
  vi.resetModules();
  mockApi([]);
  await typeIn('vfv.to');
  fireEvent.submit(screen.getByLabelText('Search symbol').closest('form'));
  expect(push).toHaveBeenCalledWith('/positions/VFV.TO');
  vi.doUnmock('next/navigation');
});
