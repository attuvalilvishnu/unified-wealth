import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DividendsView } from '@/components/dividends/DividendsView';
import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';
import { SAMPLE_FX_RATE, SAMPLE_HOLDINGS } from '@/lib/sample/portfolioSample';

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
    for (const name of [/^Expected in/, 'Upcoming dividends', /^By holding/, 'Dividends by year', 'Payout history (14)']) {
      expect(screen.getByRole('heading', { name })).toBeInTheDocument();
    }
    const headings = screen.getAllByRole('heading').map((h) => h.textContent);
    expect(headings.indexOf('Dividends by year')).toBeLessThan(
      headings.indexOf('Upcoming dividends')
    );
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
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
});
