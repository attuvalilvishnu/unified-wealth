import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AccountDocumentsModal } from '@/components/accounts/AccountDocumentsModal';
import {
  expectedStatements,
  planAccount,
  planStatementHoldings,
} from '@/lib/portfolio/planAccounts';
import { planStatementsOf } from '@/lib/portfolio/settingsData';

afterEach(() => {
  vi.restoreAllMocks();
  delete global.fetch;
});

describe('statements still to come', () => {
  it('are the quarters after the latest, to the end of the last year money went in', () => {
    expect(expectedStatements('2026-09-30', 2026)).toEqual(['2026-12-31']);
    expect(expectedStatements('2026-12-31', 2026)).toEqual([]);
    expect(expectedStatements('2026-06-30', 2027)).toEqual([
      '2026-09-30',
      '2026-12-31',
      '2027-03-31',
      '2027-06-30',
      '2027-09-30',
      '2027-12-31',
    ]);
    expect(expectedStatements(null, 2026)).toEqual([]);
  });

  it('are given with each account’s latest statement', () => {
    const rows = [
      {
        brokerage: 'Example Life',
        account_name: 'Group RRSP',
        ticker: 'GROUP-RRSP-1',
        security_name: 'Fund (statement of Sep 30, 2026)',
        quantity: 2,
        current_price: 50,
      },
    ];
    expect(
      planStatementsOf(rows, 'Example Life', { 'manual:Example Life:Group RRSP': 'Mine' }),
    ).toEqual([
      {
        accountId: 'manual:Example Life:Group RRSP',
        name: 'Mine',
        value: 100,
        asOf: '2026-09-30',
        expected: ['2026-12-31'],
      },
    ]);
  });
});

describe('a broker’s statements and documents', () => {
  it('lists the accounts, the statements (latest and replaced) and the receipts with their status', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        latest: [
          {
            accountId: 'manual:Example Life:Group RRSP',
            name: 'Group RRSP',
            value: 3000,
            asOf: '2026-09-30',
            expected: ['2026-12-31'],
          },
        ],
        statements: [
          {
            id: 's2',
            statement: { plan: 'rrsp', label: 'My RRSP', value: 3000, asOf: '2026-09-30' },
            createdAt: '2026-12-28T10:00:00Z',
          },
          {
            id: 's1',
            statement: { plan: 'rrsp', label: 'My RRSP', value: 2500, asOf: '2026-06-30' },
            createdAt: '2026-07-10T10:00:00Z',
          },
        ],
        documents: [
          {
            id: 'd1',
            name: 'Example Life RRSP tax receipt',
            covers: 'RRSP 2025 · $100',
            createdAt: '2026-03-01T00:00:00Z',
            fromScreenshot: false,
          },
          {
            id: 'd2',
            name: 'Example Life contribution screenshot',
            covers: 'RRSP 2026 · $50',
            createdAt: '2026-12-01T00:00:00Z',
            fromScreenshot: true,
          },
        ],
      }),
    }));
    render(<AccountDocumentsModal open onClose={() => {}} brokerage="Example Life" />);

    expect(await screen.findByRole('link', { name: 'Group RRSP' })).toBeInTheDocument();
    expect(screen.getByText(/Still to come: Dec 31, 2026 statement/)).toBeInTheDocument();
    expect(screen.getByText('Latest')).toBeInTheDocument();
    expect(screen.getByText('Replaced')).toBeInTheDocument();
    expect(screen.getByText('Receipt')).toBeInTheDocument();
    expect(screen.getByText('Not verified')).toBeInTheDocument();
    expect(global.fetch).toHaveBeenCalledWith('/api/accounts/documents?brokerage=Example%20Life');
  });

  it('uploads statements from here, and links to the receipt upload', async () => {
    global.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({ latest: [], statements: [], documents: [] }),
    }));
    const onUploadStatements = vi.fn();
    render(
      <AccountDocumentsModal
        open
        onClose={() => {}}
        brokerage="Example Life"
        onUploadStatements={onUploadStatements}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /Upload statements/ }));
    expect(onUploadStatements).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Upload receipts or screenshots' })).toHaveAttribute(
      'href',
      '/accounts?action=cra',
    );
  });
});

it('keeps the statement’s value to the cent, though its unit price is rounded', () => {
  const [fund] = planStatementHoldings(planAccount('rrsp'), {
    value: 3437.24,
    funds: [{ code: '1', name: 'Fund', units: 109.81554, price: 31.3, value: 3437.24 }],
  });
  expect(Math.round(fund.quantity * fund.price * 100) / 100).toBe(3437.24);
});
