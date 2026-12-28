import React from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { PreferencesProvider } from '@/components/layout/PreferencesContext';
import { HoldingDetailClient } from '@/components/holdings/HoldingDetailClient';

const account = {
  id: 'manual:Example Life:Group RPP',
  brokerageName: 'Example Life',
  accountName: 'Group RPP',
  accountType: 'RPP',
  currency: 'CAD',
  cashBalance: 0,
};
const fund = {
  id: 'h1',
  accountId: account.id,
  brokerageName: 'Example Life',
  ticker: 'GROUP-RPP-1111',
  securityName: 'Example Target 2055 (statement of Sep 30, 2026)',
  assetType: 'OTHER',
  quantity: 38,
  currentPrice: 30,
  currency: 'CAD',
  source: 'manual',
  assetMix: [
    { name: 'Cdn Lrg Cap Eqty', pct: 21.3, focus: 'canada' },
    { name: 'US Large Cap Eqty', pct: 45, focus: 'us' },
    { name: "Int'l Equity", pct: 29, focus: 'world' },
    { name: 'Specialty', pct: 4.7, focus: 'other' },
  ],
  growthLog: [{ asOf: '2026-09-30', growth: 20, addedOn: '2026-12-28' }],
  planReturns: { sinceFirst: 14, oneYear: 18.2, firstContribution: '2026-01-30' },
};

describe('a group plan fund’s position page', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    window.localStorage.clear();
    global.fetch = vi.fn().mockResolvedValue({ ok: false, json: async () => ({}) });
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('gives the statement’s unit price, the plan’s gain and money put in, and its asset mix', async () => {
    render(
      <PreferencesProvider initialCurrency="CAD" initialTheme="dark">
        <HoldingDetailClient
          symbol="GROUP-RPP-1111"
          accounts={[account]}
          holdings={[fund]}
          transactions={[]}
          fxRate={{ rate: 1.4 }}
        />
      </PreferencesProvider>,
    );
    expect(screen.getByText('Unit price from the statement of Sep 30, 2026')).toBeInTheDocument();
    expect(screen.getByText(/no market price history/)).toBeInTheDocument();
    expect(screen.getByText('Gain in this plan')).toBeInTheDocument();
    expect(screen.getByText(/put in since Jan 30, 2026/)).toBeInTheDocument();
    expect(screen.getByText('18.2% return in 1 year (statement)')).toBeInTheDocument();
    expect(screen.getByText('Asset mix')).toBeInTheDocument();
    expect(screen.getByText('US Large Cap Eqty')).toBeInTheDocument();
    expect(screen.getByText('45.0%')).toBeInTheDocument();
  });
});
