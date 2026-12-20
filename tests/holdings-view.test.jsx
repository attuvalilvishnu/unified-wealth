import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HoldingsView } from '@/components/holdings/HoldingsView';
import { PreferencesProvider, usePreferences } from '@/components/layout/PreferencesContext';
import { SAMPLE_ACCOUNTS, SAMPLE_FX_RATE, SAMPLE_HOLDINGS } from '@/lib/sample/portfolioSample';

function HideButton() {
  const { toggleHideBalances } = usePreferences();
  return <button onClick={toggleHideBalances}>toggle hidden</button>;
}

const renderPage = (props = {}) =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <HideButton />
      <main>
        <HoldingsView
          initialHoldings={SAMPLE_HOLDINGS}
          accounts={SAMPLE_ACCOUNTS}
          fxRate={SAMPLE_FX_RATE}
          {...props}
        />
      </main>
    </PreferencesProvider>
  );

const rows = () => screen.getAllByRole('listitem');
const choose = (filter, option) => {
  fireEvent.click(screen.getByRole('button', { name: filter }));
  fireEvent.click(screen.getByRole('option', { name: option }));
};

describe('Holdings page', () => {
  it('shows the total and one linked row per position, without a table', () => {
    renderPage();
    expect(screen.getByRole('region', { name: 'Holdings summary' })).toHaveTextContent(
      '$144,779.32'
    );
    expect(rows()).toHaveLength(8);
    expect(within(rows()[0]).getByRole('link')).toHaveAttribute('href', '/holdings/VOO');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('keeps positions without a known gain last in both gain sorts', () => {
    renderPage();
    choose('Sort holdings', 'Highest gain');
    expect(rows().at(-1)).toHaveTextContent('AAPL');
    choose('Sort holdings', 'Lowest gain');
    expect(rows()[0]).toHaveTextContent('TD');
    expect(rows().at(-1)).toHaveTextContent('AAPL');
  });

  it('counts and clears every filter, including the account type', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }));
    choose('Filter by type of account', 'RRSP');
    expect(rows()).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Filters (1)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear search and filters' }));
    expect(rows()).toHaveLength(8);
  });

  it('adds up the same symbol held in two accounts', () => {
    const voo = SAMPLE_HOLDINGS.find((h) => h.ticker === 'VOO');
    renderPage({ initialHoldings: [voo, { ...voo, id: 'second', accountName: 'Other' }] });
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'By symbol' }));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent('2 accounts');
    expect(rows()[0]).toHaveTextContent('$59,041.36');
  });

  it('hides every amount and quantity when balances are hidden', () => {
    renderPage();
    const main = screen.getByRole('main');
    expect(main.textContent).toMatch(/\$\d/);
    fireEvent.click(screen.getByText('toggle hidden'));
    expect(main.textContent).not.toMatch(/\$\d|\d @/);
  });

  it('offers delete only for manual holdings', () => {
    const onDelete = vi.fn();
    renderPage({ onDeleteManualHolding: onDelete });
    const buttons = screen.getAllByRole('button', { name: /^Delete/ });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
