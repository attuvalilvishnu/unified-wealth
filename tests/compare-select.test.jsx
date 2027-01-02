import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/portfolio',
  useSearchParams: () => new URLSearchParams(),
}));

import { resetPortfolioView, showPortfolioView } from './helpers/portfolioView';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { PortfolioBreakdownView } from '@/components/portfolio/PortfolioBreakdownView';
import { compareHref, parseCompare, parseMode, parsePeriod } from '@/lib/market/compareLink';

describe('compare links', () => {
  it('opens Plan → Securities with the picked securities, at most five, no group plan funds', () => {
    expect(compareHref(['vfv.to', 'VOO', 'VOO', 'GROUP-RPP-1'])).toBe(
      '/plan?tab=securities&compare=VFV.TO,VOO',
    );
    expect(parseCompare('VFV.TO,voo,GROUP-RPP-1,<bad>,A,B,C,D')).toEqual([
      'VFV.TO',
      'VOO',
      'A',
      'B',
      'C',
    ]);
    // Hidden ones go along, only those picked, and never all but one
    expect(compareHref(['VFV.TO', 'VOO', 'XEQT.TO'], ['VOO', 'SCHD'])).toBe(
      '/plan?tab=securities&compare=VFV.TO,VOO,XEQT.TO&hide=VOO',
    );
    expect(compareHref(['VFV.TO', 'VOO', 'XEQT.TO'], ['VOO', 'XEQT.TO'])).toBe(
      '/plan?tab=securities&compare=VFV.TO,VOO,XEQT.TO',
    );
    expect(parseCompare(null)).toEqual([]);
  });

  it('carries the period and the $10k growth view, and drops ones the page lacks', () => {
    expect(compareHref(['VFV.TO', 'VOO'], [], { period: '1d', mode: 'growth' })).toBe(
      '/plan?tab=securities&compare=VFV.TO,VOO&period=1D&view=growth',
    );
    expect(compareHref(['VFV.TO', 'VOO'], [], { period: '1Y' })).toBe(
      '/plan?tab=securities&compare=VFV.TO,VOO',
    );
    expect(compareHref(['VFV.TO', 'VOO'], [], { period: '2W', mode: 'pct' })).toBe(
      '/plan?tab=securities&compare=VFV.TO,VOO',
    );
    expect(parsePeriod('max')).toBe('MAX');
    expect(parsePeriod('x')).toBeNull();
    expect(parseMode('GROWTH')).toBe('growth');
    expect(parseMode(null)).toBe('pct');
  });
});

const account = {
  id: 'a',
  brokerageName: 'Questrade',
  accountName: 'RRSP',
  accountType: 'RRSP',
  currency: 'CAD',
  cashBalance: 0,
  totalBalance: 3000,
};
const holding = (ticker, assetType, value) => ({
  id: ticker,
  accountId: 'a',
  brokerageName: 'Questrade',
  accountType: 'RRSP',
  ticker,
  securityName: `${ticker} fund`,
  assetType,
  quantity: value / 10,
  averageCost: 10,
  costBasisReliable: true,
  currentPrice: 10,
  currency: 'CAD',
  marketValue: value,
});

describe('Portfolio Holdings table', () => {
  const open = () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    resetPortfolioView();
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PortfolioBreakdownView
          accounts={[account]}
          holdings={[
            holding('XEQT.TO', 'ETF', 1500),
            holding('VFV.TO', 'ETF', 1000),
            holding('GROUP-RPP-1', 'Mutual Fund', 500),
          ]}
          transactions={[]}
          snapshots={[]}
          fxRate={{ rate: 1.4 }}
        />
      </PreferencesProvider>,
    );
    showPortfolioView('Holdings');
    return screen.getByRole('region', { name: 'Consolidated holdings' });
  };

  it('leaves mutual funds out until asked for', () => {
    const table = open();
    expect(within(table).queryByText('GROUP-RPP-1')).not.toBeInTheDocument();
    expect(within(table).getAllByText('XEQT').length).toBeGreaterThan(0);
    fireEvent.click(within(table).getByRole('button', { name: 'Mutual funds' }));
    fireEvent.click(screen.getByRole('option', { name: 'With mutual funds' }));
    expect(within(table).getByText('GROUP-RPP-1')).toBeInTheDocument();
  });

  it('picks two or more to compare, and opens the compare page with them', () => {
    const table = open();
    fireEvent.click(within(table).getByRole('button', { name: 'Compare' }));
    const bar = () => screen.getByRole('region', { name: 'Compare' });
    expect(bar()).toHaveTextContent('Pick 2 to 5 to compare');

    const rows = within(table).getAllByRole('checkbox');
    fireEvent.click(rows[0]);
    expect(bar()).toHaveTextContent('Pick one more');
    fireEvent.click(rows[1]);
    // Compare opens the summary, which goes on to the full comparison
    fireEvent.click(within(bar()).getByRole('button', { name: 'Compare (2)' }));
    const panel = screen.getByRole('dialog', { name: 'Compare' });
    expect(within(panel).getByRole('link', { name: 'See full comparison' })).toHaveAttribute(
      'href',
      '/plan?tab=securities&compare=XEQT.TO,VFV.TO',
    );
    fireEvent.click(within(panel).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog', { name: 'Compare' })).not.toBeInTheDocument();
    // A second tap takes it off again
    fireEvent.click(rows[1]);
    expect(bar()).toHaveTextContent('Pick one more');

    fireEvent.click(within(bar()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('region', { name: 'Compare' })).not.toBeInTheDocument();
    expect(within(table).queryAllByRole('checkbox')).toHaveLength(0);
  });
});
