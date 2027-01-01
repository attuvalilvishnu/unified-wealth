import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useSyncExternalStore } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DividendsView } from '@/components/dividends/DividendsView';
import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';
import { SAMPLE_FX_RATE, SAMPLE_HOLDINGS } from '@/lib/sample/portfolioSample';

// Like Next.js, follow the address when the page changes it.
const listeners = new Set();
const replaceState = window.history.replaceState.bind(window.history);
window.history.replaceState = (...args) => {
  replaceState(...args);
  act(() => listeners.forEach((listener) => listener()));
};
vi.mock('next/navigation', () => ({
  useSearchParams: () =>
    new URLSearchParams(
      useSyncExternalStore(
        (listener) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        () => window.location.search
      )
    ),
}));

beforeEach(() => window.history.replaceState(null, '', '/dividends'));

const transactions = Array.from({ length: 14 }, (_, i) => ({
  id: `d${i}`,
  accountId: 'a',
  brokerageName: i % 2 ? 'Questrade' : 'Wealthsimple',
  accountName: i % 2 ? 'RRSP' : 'TFSA',
  ticker: i % 2 ? 'MSFT' : 'XEQT.TO',
  transactionType: 'DIVIDEND',
  totalAmount: 10 + i,
  currency: 'CAD',
  transactionDate: `${i < 7 ? 2025 : 2026}-0${(i % 7) + 1}-15`,
}));

function HideButton() {
  const { toggleHideBalances } = usePreferences();
  return <button onClick={toggleHideBalances}>toggle hidden</button>;
}

const renderPage = (props = {}) =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <HideButton />
      <main>
        <DividendsView
          transactions={transactions}
          holdings={SAMPLE_HOLDINGS}
          fxRate={SAMPLE_FX_RATE}
          {...props}
        />
      </main>
    </PreferencesProvider>
  );

describe('Dividends page', () => {
  it('shows the total, the sections and the yearly breakdown on one page', () => {
    renderPage();
    const hero = screen.getByRole('region', { name: 'Dividends earned' });
    expect(hero).toHaveTextContent('$231.00');
    expect(hero).toHaveTextContent('$140.00 in 2026');
    for (const name of [/^By holding/, 'Dividends by year', 'Payout history (14)']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    // Money still to come is in the Forecast view, not with what was earned.
    for (const name of ['Goal and yield', 'Upcoming dividends', /^Dividends expected in/]) {
      expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('table')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Forecast' }));
    for (const name of [/^Dividends expected in/, 'Goal and yield', 'Upcoming dividends']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
  });

  it('shows one year, or the estimate for next year, when picked', () => {
    renderPage();
    const pick = (name) => {
      fireEvent.click(screen.getByRole('button', { name: 'Dividend period' }));
      fireEvent.click(screen.getByRole('option', { name }));
    };
    pick('2026');
    const hero = screen.getByRole('region', { name: 'Dividends earned' });
    expect(hero).toHaveTextContent('$140.00');
    expect(hero).not.toHaveTextContent('all time');
    expect(screen.getByText('Dividends earned in 2026')).toBeInTheDocument();
    // Only 2026 is left on the page.
    const page = screen.getByRole('main');
    expect(page).not.toHaveTextContent('2025');
    expect(page).not.toHaveTextContent('$231.00');
    for (const name of ['Goal and yield', 'Dividends by year']) {
      expect(screen.queryByRole('heading', { name })).not.toBeInTheDocument();
    }
    expect(screen.queryByRole('group', { name: 'Dividend chart period' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payout history (7)' })).toBeInTheDocument();
    const holdings = screen.getByRole('region', { name: 'By holding (2)' });
    expect(within(holdings).getAllByRole('listitem')[0]).toHaveTextContent('4 payouts');

    // Nothing is upcoming in a year that is over.
    pick('2025');
    expect(page).not.toHaveTextContent('Jan 2027');
    expect(page).toHaveTextContent('$91.00');
    expect(screen.queryByRole('heading', { name: 'Upcoming dividends' })).not.toBeInTheDocument();

    // Next year's estimate is the Forecast view, not a year in the list.
    fireEvent.click(screen.getByRole('button', { name: 'Dividend period' }));
    expect(screen.queryByRole('option', { name: '2027 expected' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: '2025' }));
    fireEvent.click(screen.getByRole('button', { name: 'Forecast' }));
    const expected = screen.getByRole('region', { name: 'Dividends expected' });
    expect(expected).toHaveTextContent('Estimate from the last 12 months');
    expect(screen.getByRole('heading', { name: /^Dividends expected in/ })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Top dividend payers' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dividend period' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Dividends earned' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: /^Payout history/ })).not.toBeInTheDocument();

    // Earned goes back to the year shown before, and has no forecast.
    fireEvent.click(screen.getByRole('button', { name: 'Earned' }));
    expect(screen.getByRole('button', { name: 'Dividend period' })).toHaveTextContent('2025');
    expect(screen.queryByRole('heading', { name: /^Dividends expected in/ })).not.toBeInTheDocument();

    pick('All time');
    expect(screen.getByRole('heading', { name: 'Dividends by year' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Payout history (14)' })).toBeInTheDocument();
  });

  it('opens on the period in the address', () => {
    window.history.replaceState(null, '', '/dividends?period=2025');
    const { unmount } = renderPage();
    expect(screen.getByRole('button', { name: 'Dividend period' })).toHaveTextContent('2025');
    expect(screen.getByRole('heading', { name: 'Payout history (7)' })).toBeInTheDocument();
    unmount();

    window.history.replaceState(null, '', '/dividends?period=nonsense');
    renderPage();
    expect(screen.getByRole('button', { name: 'Dividend period' })).toHaveTextContent('All time');
  });

  it('expands, searches and sorts the payout history', () => {
    renderPage();
    const section = screen.getByRole('region', { name: /^Payout history/ });
    expect(within(section).getAllByRole('listitem')).toHaveLength(10);
    fireEvent.click(within(section).getByRole('button', { name: 'Show all (14)' }));
    expect(within(section).getAllByRole('listitem')).toHaveLength(14);

    fireEvent.click(within(section).getByRole('button', { name: 'Sort dividend payouts' }));
    fireEvent.click(screen.getByRole('option', { name: 'Highest amount' }));
    expect(within(section).getAllByRole('listitem')[0]).toHaveTextContent('+$23.00');

    fireEvent.change(within(section).getByRole('searchbox'), { target: { value: 'rrsp' } });
    expect(within(section).getAllByRole('listitem')).toHaveLength(7);
  });

  it('shows the eight biggest payers and adds up the rest', () => {
    renderPage({
      transactions: Array.from({ length: 10 }, (_, i) => ({
        ...transactions[0], id: `p${i}`, ticker: `PAY${i}`, totalAmount: 100 - i,
      })),
    });
    const card = screen.getByRole('heading', { name: 'Top dividend payers' }).closest('section');
    const items = within(card).getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toHaveLength(9);
    expect(items[0]).toBe('PAY0$100.00');
    expect(items[7]).toBe('PAY7$93.00');
    expect(items[8]).toBe('Other$183.00');
  });

  it('hides every amount when balances are hidden', () => {
    renderPage();
    const main = screen.getByRole('main');
    expect(main.textContent).toMatch(/\$\d/);
    fireEvent.click(screen.getByText('toggle hidden'));
    fireEvent.click(within(main).getByRole('button', { name: 'Yearly' }));
    expect(main.textContent).not.toMatch(/\$\d/);
  });

  it('handles having no dividends', () => {
    renderPage({ transactions: [], holdings: [] });
    expect(screen.getByText('No dividends recorded yet')).toBeInTheDocument();
    expect(screen.getByText('No payouts found')).toBeInTheDocument();
  });

  it('opens on the forecast on a phone, and on what was earned on a wider screen', () => {
    const original = window.matchMedia;
    window.matchMedia = (query) => ({ matches: query === '(max-width: 720px)' });
    const { unmount } = renderPage();
    expect(screen.getByRole('button', { name: 'Forecast' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('heading', { name: /^Dividends expected in/ })).toBeInTheDocument();
    unmount();

    window.history.replaceState(null, '', '/dividends');
    window.matchMedia = () => ({ matches: false });
    renderPage();
    expect(screen.getByRole('button', { name: 'Earned' })).toHaveAttribute('aria-pressed', 'true');
    window.matchMedia = original;
  });

  it('filters by account, listing only the chosen broker’s accounts with dividends', () => {
    renderPage();
    const hero = () => screen.getByRole('region', { name: 'Dividends earned' });
    const openAccounts = () => fireEvent.click(screen.getByRole('button', { name: 'Account' }));

    openAccounts();
    // Only accounts with dividends: paid, or expected from what they hold
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'All accounts',
      'TFSA · Wealthsimple',
      'RRSP · Questrade',
      'TFSA · Questrade',
    ]);
    fireEvent.click(screen.getByRole('option', { name: 'TFSA · Wealthsimple' }));
    // Only the Wealthsimple TFSA's payouts: 10 + 12 + ... + 22
    expect(hero()).toHaveTextContent('$112.00');

    // The account stays picked in the forecast
    fireEvent.click(screen.getByRole('button', { name: 'Forecast' }));
    expect(screen.getByRole('button', { name: 'Account' })).toHaveTextContent('TFSA');
    fireEvent.click(screen.getByRole('button', { name: 'Earned' }));

    // Another broker: back to all its accounts. Only its RRSP has dividends there, so there is
    // no account to choose
    fireEvent.click(screen.getByRole('tab', { name: 'Questrade' }));
    expect(hero()).toHaveTextContent('$119.00');
    expect(screen.queryByRole('button', { name: 'Account' })).not.toBeInTheDocument();

    // Wealthsimple: its accounts with dividends only
    fireEvent.click(screen.getByRole('tab', { name: 'Wealthsimple' }));
    expect(hero()).toHaveTextContent('$112.00');
    expect(screen.queryByRole('button', { name: 'Account' })).not.toBeInTheDocument();
  });
});
