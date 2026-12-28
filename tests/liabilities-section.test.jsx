import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiabilitiesSection } from '@/components/accounts/LiabilitiesSection';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/actions/refreshPages', () => ({ clearLoadedPages: () => Promise.resolve() }));
vi.mock('@/components/layout/PreferencesContext', () => ({
  usePreferences: () => ({ hideBalances: false }),
}));

// Made-up loan
const loan = {
  id: 'l1',
  kind: 'car_loan',
  name: 'Car loan',
  lender: 'Bank',
  balance: 15000,
  originalAmount: 20000,
  interestRate: 6,
  payment: 500,
  paymentFrequency: 'monthly',
  startDate: null,
  endDate: null,
  nextPaymentDate: '2999-01-01',
  termMonths: null,
  asOf: '2026-12-01',
  source: 'manual',
  currency: 'CAD',
};

afterEach(() => vi.unstubAllGlobals());

describe('LiabilitiesSection', () => {
  it('shows the total loan amount, what is owed and what is paid down', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [loan] }) })),
    );
    render(<LiabilitiesSection />);
    expect(await screen.findByText('Total loan amount')).toBeInTheDocument();
    expect(screen.getByText('Owed today')).toBeInTheDocument();
    expect(screen.getAllByText('$20,000.00').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\$5,000\.00/).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Add a car loan' })).toBeInTheDocument();
  });

  it('opens the form at the start date from "Add its start date"', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [loan] }) })),
    );
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add its start date' }));
    expect(screen.getByLabelText('Loan started')).toHaveFocus();
  });

  it('shows every payment in a side panel', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [loan] }) })),
    );
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'See every payment' }));
    const panel = await screen.findByRole('dialog');
    expect(panel).toHaveTextContent('Every payment');
    expect(panel.querySelectorAll('tbody tr').length).toBeGreaterThan(10);
  });

  it('asks before deleting a loan', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ liabilities: [loan] }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Car loan' }));
    expect(screen.getByRole('dialog', { name: 'Delete this loan?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Car loan' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await vi.waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/liabilities?id=l1',
        expect.objectContaining({ method: 'DELETE' }),
      ),
    );
  });

  it('records an extra payment in a side panel', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [loan] }) })),
    );
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record a payment' }));
    const panel = screen.getByRole('dialog', { name: /Record a payment/ });
    fireEvent.change(screen.getByLabelText('Extra payment'), { target: { value: '$1,000' } });
    expect(panel).toHaveTextContent('Owed after it');
    expect(panel).toHaveTextContent('$14,000.00');
  });

  it('works the term end out again from the start date, over a saved one', async () => {
    const saved = { ...loan, startDate: '2025-09-01', termMonths: 72, endDate: '2031-09-28' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [saved] }) })),
    );
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Update' }));
    expect(screen.getByText(/The start and term give Sep 1, 2031/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Loan started'), { target: { value: '2025-08-01' } });
    expect(screen.getByLabelText(/Term ends/)).toHaveValue('2031-08-01');
  });
});
