import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';

let query = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/plan',
  useSearchParams: () => new URLSearchParams(query),
}));

import { PlanClient, planHref, planTabOf } from '@/components/plan/PlanClient';
import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import nextConfig from '../next.config.mjs';

const open = () =>
  render(
    <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
      <PlanClient />
    </PreferencesProvider>,
  );

beforeEach(() => {
  query = '';
  window.localStorage.clear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ history: [], dividends: [] }) })),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the Plan page', () => {
  it('opens on My plan, the calculator, with the other two as tabs of the same page', () => {
    open();
    expect(screen.getByRole('heading', { name: 'Plan', level: 1 })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'My plan' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Where it could be' })).toBeInTheDocument();
  });

  it('moves between the tabs without a reload, the address following', () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Compare mixes' }));
    expect(screen.getByRole('heading', { name: 'Compare portfolio mixes' })).toBeInTheDocument();
    expect(replace).toHaveBeenLastCalledWith(null, '', '/plan?tab=mixes');
    // The Securities and Portfolio mixes switch of the old page is now these tabs
    expect(screen.queryByRole('group', { name: 'What to compare' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Securities' }));
    expect(
      screen.getByRole('region', { name: 'Select securities to compare' }),
    ).toBeInTheDocument();
    expect(replace).toHaveBeenLastCalledWith(null, '', '/plan?tab=securities');

    // Back to My plan, as it was left
    fireEvent.click(screen.getByRole('button', { name: 'My plan' }));
    expect(screen.getByRole('region', { name: 'Where it could be' })).toBeInTheDocument();
    expect(replace).toHaveBeenLastCalledWith(null, '', '/plan');
    replace.mockRestore();
  });

  it('opens the tab in the address', () => {
    query = 'tab=mixes';
    open();
    expect(screen.getByRole('button', { name: 'Compare mixes' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('heading', { name: 'Compare portfolio mixes' })).toBeInTheDocument();
  });

  it('gives Compare mixes the plan: its years, and what it adds to the account', () => {
    const account = {
      id: 'acc-1',
      brokerageName: 'Wealthsimple',
      accountName: 'TFSA',
      accountType: 'TFSA',
      currency: 'CAD',
      cashBalance: 1000,
      totalBalance: 21000,
    };
    const holding = {
      id: 'h-1',
      accountId: 'acc-1',
      brokerageName: 'Wealthsimple',
      accountName: 'TFSA',
      accountType: 'TFSA',
      ticker: 'XEQT.TO',
      quantity: 500,
      averageCost: 36,
      currentPrice: 40,
      currency: 'CAD',
      marketValue: 20000,
    };
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PlanClient accounts={[account]} holdings={[holding]} fxRate={{ rate: 1.4 }} />
      </PreferencesProvider>,
    );
    // In the plan: $6,000 a year, over 30 years
    fireEvent.click(screen.getByRole('button', { name: /Edit plan/ }));
    const sheet = screen.getByRole('dialog', { name: 'Your plan' });
    fireEvent.change(within(sheet).getByRole('spinbutton', { name: 'Add each year' }), {
      target: { value: '6000' },
    });
    fireEvent.click(within(sheet).getByRole('button', { name: '30' }));

    fireEvent.click(screen.getByRole('button', { name: 'Compare mixes' }));
    // The plan's $6,000 a year all fits the TFSA, added a year at a time as in the plan; the start
    // is what the TFSA holds
    expect(screen.getByRole('button', { name: /Edit mixes/ })).toHaveTextContent(
      '$20,000 to start · $6,000 a year · 30 years · TFSA',
    );
  });

  it('sends a saved mix to My plan: its return, for the plan or the account it was made for', () => {
    const mixes = [
      {
        id: 'mix-a',
        name: 'Steady',
        rows: [{ symbol: 'XEQT.TO', weight: 100 }],
        returnPct: 8.4,
        yieldPct: 2,
        months: 180,
        account: 'ALL',
      },
      {
        id: 'mix-t',
        name: 'TFSA growth',
        rows: [{ symbol: 'VFV.TO', weight: 100 }],
        returnPct: 12.6,
        yieldPct: 1,
        months: 60,
        account: 'TFSA',
      },
    ];
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <PlanClient savedMixes={mixes} />
      </PreferencesProvider>,
    );
    const useFromMixes = (name) => {
      fireEvent.click(screen.getByRole('button', { name: 'Compare mixes' }));
      fireEvent.click(screen.getByRole('button', { name: /Edit mixes/ }));
      fireEvent.click(screen.getByRole('button', { name: `Use ${name} in My plan` }));
    };

    useFromMixes('Steady');
    expect(screen.getByRole('button', { name: 'My plan' })).toHaveAttribute('aria-pressed', 'true');
    let sheet = within(screen.getByRole('dialog', { name: 'Your plan' }));
    expect(sheet.getByRole('spinbutton', { name: 'Expected return a year' })).toHaveValue(8.4);
    expect(sheet.getByRole('button', { name: /8\.4%\s*Steady/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    fireEvent.click(sheet.getByRole('button', { name: 'Close plan' }));

    // Made for a TFSA: the TFSA's own return in the split
    useFromMixes('TFSA growth');
    sheet = within(screen.getByRole('dialog', { name: 'Your plan' }));
    expect(sheet.getByRole('checkbox', { name: 'Split by account' })).toBeChecked();
    expect(sheet.getByRole('spinbutton', { name: 'TFSA expected return a year' })).toHaveValue(
      12.6,
    );
    expect(sheet.getByRole('combobox', { name: 'TFSA return from a saved mix' })).toHaveValue(
      'mix-t',
    );
    expect(sheet.getByRole('spinbutton', { name: 'Expected return a year' })).toHaveValue(8.4);
  });

  it('reads the tab, and takes the old Calculator and Analyse addresses to it', async () => {
    expect(planTabOf('securities')).toBe('securities');
    expect(planTabOf('nope')).toBe('plan');
    expect(planTabOf(null)).toBe('plan');
    expect(planHref('plan')).toBe('/plan');
    expect(planHref('mixes')).toBe('/plan?tab=mixes');
    const redirects = await nextConfig.redirects();
    expect(redirects).toContainEqual({
      source: '/calculator',
      destination: '/plan',
      permanent: true,
    });
    expect(redirects).toContainEqual({
      source: '/analyse',
      destination: '/plan?tab=securities',
      permanent: true,
    });
  });
});
