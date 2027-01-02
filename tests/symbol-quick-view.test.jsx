import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookThroughStocks, quickViewOf, SymbolQuickView } from '@/components/common/SymbolQuickView';
import { useCompareSelect } from '@/components/common/CompareSelect';

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// Made-up funds and stocks only
const history = Array.from({ length: 300 }, (_, i) => ({
  date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
  close: 10 + i / 100,
}));

describe('quickViewOf', () => {
  it('uses the reader value first, and the management fee when there is no MER', () => {
    const item = quickViewOf('ZZQA.TO', {
      quote: { price: 10, currency: 'CAD', instrumentType: 'ETF' },
      fundamentals: { dividendYieldPct: 1.1, aumLabel: '$9M' },
      fundDetails: {
        status: 'ok',
        data: {
          autoFields: ['dividendYieldPct', 'managementFeePct', 'dividendFrequency'],
          dividendYieldPct: 2.5,
          managementFeePct: 0.2,
          dividendFrequency: 'Monthly',
        },
      },
    });
    expect(item.dividendYieldPct).toBe(2.5);
    expect(item.merPct).toBeNull();
    expect(item.managementFeePct).toBe(0.2);
    expect(item.paidHowOften).toBe('Monthly');
    expect(item.aumLabel).toBe('$9M');
  });
});

describe('lookThroughStocks', () => {
  it('weights each fund inside by its share, biggest first', () => {
    const funds = [
      { symbol: 'AAA', weightPct: 60 },
      { symbol: 'BBB', weightPct: 40 },
    ];
    const profiles = {
      AAA: { topHoldings: [{ symbol: 'XYZ', name: 'Xyz Co', weightPct: 10 }] },
      BBB: {
        topHoldings: [
          { symbol: 'XYZ', name: 'Xyz Co', weightPct: 5 },
          { symbol: 'QRS', name: 'Qrs Co', weightPct: 20 },
        ],
      },
    };
    expect(lookThroughStocks(funds, profiles)).toEqual([
      { symbol: 'XYZ', name: 'Xyz Co', weightPct: 8 },
      { symbol: 'QRS', name: 'Qrs Co', weightPct: 8 },
    ]);
  });
});

describe('SymbolQuickView', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the facts that are known, the payout, and opens a holding inside', async () => {
    const answers = {
      ZZQB: {
        quote: { price: 20, currency: 'USD', instrumentType: 'ETF', dayChangePct: 0.5 },
        history,
        fundamentals: {
          merPct: 0.15,
          dividendYieldPct: 0.33,
          topHoldings: [{ symbol: 'XYZ', name: 'Xyz Co', weightPct: 9 }],
        },
        dividends: [],
      },
      XYZ: { quote: { price: 5, currency: 'USD' }, history, fundamentals: { marketCapLabel: '$1B' } },
    };
    vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      const symbol = decodeURIComponent(String(url).split('/api/instruments/')[1].split('?')[0]);
      return { ok: true, json: async () => answers[symbol] || {} };
    });
    render(<SymbolQuickView open symbol="ZZQB" href="/positions/ZZQB" onClose={() => {}} />);
    expect(await screen.findByText('0.15%')).toBeInTheDocument();
    expect(screen.getByText('0.33%')).toBeInTheDocument();
    // Nothing known: no row with a dash
    expect(screen.queryByText('Fund size')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /XYZ.*Open its quick view/ }));
    await waitFor(() => expect(screen.getByText('$1B')).toBeInTheDocument());
    expect(screen.getByRole('link', { name: /Open full page/ })).toHaveAttribute('href', '/positions/XYZ');
    fireEvent.click(screen.getByRole('button', { name: /Back to ZZQB/ }));
    expect(await screen.findByText('0.15%')).toBeInTheDocument();
  });
});

describe('SymbolQuickView compare and list steps', () => {
  afterEach(() => vi.restoreAllMocks());

  const fund = { quote: { price: 20, currency: 'USD', instrumentType: 'ETF' }, history, fundamentals: { merPct: 0.1 } };
  const mockFetch = () =>
    vi.spyOn(global, 'fetch').mockImplementation(async () => ({ ok: true, json: async () => fund }));

  it('adds to the page picks, compares two right there, and a ✕ takes one out', async () => {
    mockFetch();
    const { result } = renderHook(() => useCompareSelect());
    act(() => {
      result.current.start();
      result.current.toggle('ZZQC');
    });
    const view = render(
      <SymbolQuickView open symbol="ZZQD" href="/positions/ZZQD" onClose={() => {}} compareSelect={result.current} />
    );
    await screen.findByText('0.10%');
    fireEvent.click(screen.getByRole('button', { name: /Add to compare/ }));
    expect(result.current.picked).toEqual(['ZZQC', 'ZZQD']);
    view.rerender(
      <SymbolQuickView open symbol="ZZQD" href="/positions/ZZQD" onClose={() => {}} compareSelect={result.current} />
    );
    expect(screen.getByRole('button', { name: /Added to compare \(2\)/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Compare 2/ }));
    expect(await screen.findByRole('dialog', { name: 'Compare' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Remove ZZQC from compare/ }));
    expect(result.current.picked).toEqual(['ZZQD']);
  });

  it('steps to the row above and below', async () => {
    mockFetch();
    const onPrev = vi.fn();
    render(
      <SymbolQuickView
        open
        symbol="ZZQD"
        href="/positions/ZZQD"
        onClose={() => {}}
        previous={{ symbol: 'ZZQC', open: onPrev }}
        next={null}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Previous: ZZQC' }));
    expect(onPrev).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'No next one' })).toBeDisabled();
  });
});

describe('SymbolQuickView for a stock', () => {
  afterEach(() => vi.restoreAllMocks());

  it('lists the ETFs that hold it in place of a description, and names the rows around it', async () => {
    vi.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('/held-by')) {
        return {
          ok: true,
          json: async () => ({
            checked: 40,
            funds: [
              { fund: 'ZZF1', name: 'Made-up Tech Fund', weightPct: 12 },
              { fund: 'ZZF2.TO', name: 'Made-up Canada Fund', weightPct: 3 },
            ],
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          quote: { price: 10, currency: 'USD', instrumentType: 'EQUITY' },
          history,
          fundamentals: { marketCapLabel: '$2B', description: 'A long description.' },
        }),
      };
    });
    render(
      <SymbolQuickView
        open
        symbol="ZZST"
        href="/positions/ZZST"
        onClose={() => {}}
        previous={{ symbol: 'ZZUP', open: () => {} }}
        next={{ symbol: 'ZZDN', open: () => {} }}
      />
    );
    expect(await screen.findByText('ETFs that hold ZZST (2)')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Canada 1' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /ZZF1.*Open its quick view/ })).toBeInTheDocument();
    expect(screen.queryByText('A long description.')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous: ZZUP' })).toHaveTextContent('ZZUP');
    expect(screen.getByRole('button', { name: 'Next: ZZDN' })).toHaveTextContent('ZZDN');
  });
});

describe('Compare opened from the quick view', () => {
  afterEach(() => vi.restoreAllMocks());

  it('Back returns to the quick view; ✕ closes both', async () => {
    const fund = { quote: { price: 20, currency: 'USD', instrumentType: 'ETF' }, history, fundamentals: { merPct: 0.1 } };
    vi.spyOn(global, 'fetch').mockImplementation(async () => ({ ok: true, json: async () => fund }));
    const picks = { selecting: true, picked: ['ZZQC', 'ZZQD'], isPicked: () => true, full: false, start: () => {}, toggle: () => {} };
    const onClose = vi.fn();
    render(<SymbolQuickView open symbol="ZZQD" href="/positions/ZZQD" onClose={onClose} compareSelect={picks} />);
    fireEvent.click(await screen.findByRole('button', { name: /^Compare 2/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('dialog', { name: 'ZZQD quick view' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^Compare 2/ }));
    const compareDialog = await screen.findByRole('dialog', { name: 'Compare' });
    fireEvent.click(within(compareDialog).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalled();
  });
});
