import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LiabilitiesSection } from '@/components/accounts/LiabilitiesSection';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/actions/refreshPages', () => ({ clearLoadedPages: () => Promise.resolve() }));
const prefs = vi.hoisted(() => ({ displayCurrency: 'CAD' }));
vi.mock('@/components/layout/PreferencesContext', () => ({
  usePreferences: () => ({ hideBalances: false, displayCurrency: prefs.displayCurrency }),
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

afterEach(() => {
  vi.unstubAllGlobals();
  prefs.displayCurrency = 'CAD';
});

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

  it('shows the loan in US dollars with the page in USD, and asks for amounts in CAD', async () => {
    prefs.displayCurrency = 'USD';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [loan] }) })),
    );
    render(<LiabilitiesSection fxRate={{ rate: 1.25 }} />);
    expect(await screen.findByText('Total loan amount')).toBeInTheDocument();
    // $20,000 CAD is $16,000 US
    expect(screen.getAllByText('$16,000.00').length).toBeGreaterThan(0);
    expect(screen.queryByText('$20,000.00')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Record a payment' }));
    const panel = screen.getByRole('dialog', { name: /Record a payment/ });
    expect(panel).toHaveTextContent('Type amounts in Canadian dollars, as on your loan statement.');
    // $1,000 CAD off $15,000 CAD leaves $14,000 CAD, $11,200 US
    fireEvent.change(screen.getByLabelText('Extra payment'), { target: { value: '1000' } });
    expect(panel).toHaveTextContent('$11,200.00');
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
    expect(panel).toHaveTextContent('Payments ·');
    expect(panel.querySelectorAll('tbody tr').length).toBeGreaterThan(10);
  });

  it('shows the payments made so far under History', async () => {
    const started = {
      ...loan,
      startDate: '2026-01-15',
      nextPaymentDate: '2026-02-01',
      asOf: '2026-01-15',
      extraPayments: [{ amount: 1000, paidOn: '2026-03-10' }],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [started] }) })),
    );
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'See every payment' }));
    const panel = await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'History' }));
    expect(panel).toHaveTextContent(/payments so far: \$[\d,.]+ paid, \$[\d,.]+ interest and/);
    const rows = panel.querySelectorAll('tbody tr');
    expect(rows.length).toBeGreaterThan(3);
    // Newest first; the extra payment is named
    expect(rows[rows.length - 1]).toHaveTextContent('Feb 1, 2026');
    expect(panel).toHaveTextContent('Mar 10, 2026Extra');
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

  it('keeps an extra payment paid before the balance was updated for History only', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [loan] }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record a payment' }));
    const panel = screen.getByRole('dialog', { name: /Record a payment/ });
    fireEvent.change(screen.getByLabelText('Extra payment'), { target: { value: '1000' } });
    // Paid before Dec 1, 2026, the day the balance is from: already in it
    fireEvent.change(screen.getByLabelText('Paid on'), { target: { value: '2026-11-20' } });
    expect(screen.getByRole('checkbox', { name: /Already in my balance/ })).toBeChecked();
    expect(panel).not.toHaveTextContent('$14,000.00');
    fireEvent.click(screen.getByRole('button', { name: 'Save for History' }));
    await vi.waitFor(() => {
      const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
      expect(JSON.parse(patch[1].body)).toEqual({
        id: 'l1',
        extraPayments: [{ amount: 1000, paidOn: '2026-11-20' }],
      });
    });
  });

  it('takes an extra payment off the balance when unticked', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ liabilities: [loan] }) }));
    vi.stubGlobal('fetch', fetchMock);
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Record a payment' }));
    fireEvent.change(screen.getByLabelText('Extra payment'), { target: { value: '1000' } });
    fireEvent.change(screen.getByLabelText('Paid on'), { target: { value: '2026-11-20' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Already in my balance/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Take it off the balance' }));
    await vi.waitFor(() => {
      const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
      expect(JSON.parse(patch[1].body)).toMatchObject({ id: 'l1', extraPayments: [{ amount: 1000, paidOn: '2026-11-20' }] });
      expect(JSON.parse(patch[1].body).balance).toBeGreaterThan(0);
    });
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
    // A saved loan opens locked
    expect(screen.getByLabelText('Loan started')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Unlock to edit' }));
    expect(screen.getByLabelText('Loan started')).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Save changes' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Loan started'), { target: { value: '2025-08-01' } });
    expect(screen.getByLabelText(/Term ends/)).toHaveValue('2031-08-01');
  });

  it('plans paying extra in a popup and saves it as the target', async () => {
    let saved = loan;
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'PATCH') saved = { ...saved, ...JSON.parse(init.body) };
      return { ok: true, json: async () => ({ liabilities: [saved] }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Plan it' }));
    const panel = screen.getByRole('dialog', { name: /Pay it off sooner/ });
    const saveButton = screen.getByRole('button', { name: 'Save as my target' });
    expect(saveButton).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Extra each payment'), { target: { value: '100' } });
    expect(panel).toHaveTextContent(/Target: paid off by .* with \$100\.00 extra each payment/);
    fireEvent.click(saveButton);
    const progress = await screen.findByRole('region', { name: 'Payoff target' });
    expect(progress).toHaveTextContent('With $100.00 extra each payment');
    expect(screen.getByRole('button', { name: 'Change the target' })).toBeInTheDocument();
  });

  it('saves a payoff target, then shows its progress by year', async () => {
    let saved = loan;
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'PATCH') saved = { ...saved, ...JSON.parse(init.body) };
      return { ok: true, json: async () => ({ liabilities: [saved] }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Plan it' }));
    fireEvent.change(screen.getByLabelText('Paid off by'), { target: { value: '3000-01-01' } });
    expect(screen.getByText('One lump sum now')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save as my target' }));
    const progress = await screen.findByRole('region', { name: 'Payoff target' });
    expect(progress).toHaveTextContent('Paid off by Jan 1, 3000');
    expect(progress).toHaveTextContent('2999');
    const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(JSON.parse(patch[1].body).target).toMatchObject({ date: '3000-01-01', mode: 'each' });
  });

  it('asks in its own window before removing a target', async () => {
    const goal = {
      date: '3000-01-01',
      setOn: '2026-12-01',
      mode: 'each',
      extraEach: 50,
      lumpNow: 0,
      startBalance: 15000,
      firstPayment: '2999-01-01',
      payment: 500,
      interestRate: 6,
      paymentFrequency: 'monthly',
      years: [{ year: 2999, extra: 600, endBalance: 9000 }],
    };
    let saved = { ...loan, target: goal, extraPayments: [] };
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'PATCH') saved = { ...saved, ...JSON.parse(init.body) };
      return { ok: true, json: async () => ({ liabilities: [saved] }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    const confirmSpy = vi.spyOn(window, 'confirm');
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove target' }));
    expect(screen.getByRole('dialog', { name: 'Remove this target?' })).toBeInTheDocument();
    expect(confirmSpy).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove target' }).at(-1));
    await vi.waitFor(() =>
      expect(screen.queryByRole('region', { name: 'Payoff target' })).not.toBeInTheDocument(),
    );
    confirmSpy.mockRestore();
  });

  it('opens the planning popup on the saved target, with a way to clear it', async () => {
    const goal = {
      date: '3000-01-01',
      setOn: '2026-12-01',
      mode: 'lump',
      extraEach: 0,
      lumpNow: 3000,
      startBalance: 15000,
      firstPayment: '2999-01-01',
      payment: 500,
      interestRate: 6,
      paymentFrequency: 'monthly',
      years: [{ year: 2026, extra: 3000, endBalance: 12000 }],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ liabilities: [{ ...loan, target: goal, extraPayments: [] }] }),
      })),
    );
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Change the target' }));
    expect(screen.getByLabelText('Paid off by')).toHaveValue('3000-01-01');
    expect(screen.getByRole('radio', { name: /One lump sum now/ })).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Clear target' }));
    expect(screen.getByRole('dialog', { name: 'Remove this target?' })).toBeInTheDocument();
  });

  it('records a planned payment from the target table, then shows it paid', async () => {
    const goal = {
      date: '3000-01-01',
      setOn: '2026-12-01',
      mode: 'paycheque',
      extraEach: 0,
      lumpNow: 0,
      startBalance: 15000,
      firstPayment: '2999-01-01',
      payment: 500,
      interestRate: 6,
      paymentFrequency: 'monthly',
      payday: '2026-12-04',
      lumps: [{ date: '2026-12-18', amount: 3000 }],
      years: [{ year: 2026, extra: 3000, endBalance: 12000 }],
    };
    let saved = { ...loan, target: goal, extraPayments: [] };
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'PATCH') saved = { ...saved, ...JSON.parse(init.body) };
      return { ok: true, json: async () => ({ liabilities: [saved] }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<LiabilitiesSection />);
    fireEvent.click(
      await screen.findByRole('button', { name: /Record \$3,000\.00 due Dec 18, 2026/ }),
    );
    expect(screen.getByLabelText('Extra payment')).toHaveValue('3000');
    expect(screen.getByLabelText('Paid on')).toHaveValue('2026-12-18');
    fireEvent.click(screen.getByRole('button', { name: 'Take it off the balance' }));
    await vi.waitFor(() => expect(screen.getByTitle('Paid Dec 18, 2026')).toBeInTheDocument());
  });

  it('shows every payment as it stands, or with the target', async () => {
    const goal = {
      date: '3000-01-01',
      setOn: '2026-12-01',
      mode: 'paycheque',
      extraEach: 0,
      lumpNow: 0,
      startBalance: 15000,
      firstPayment: '2999-01-01',
      payment: 500,
      interestRate: 6,
      paymentFrequency: 'monthly',
      payday: '2999-01-01',
      lumps: [{ date: '2999-03-15', amount: 3000 }],
      years: [{ year: 2999, extra: 3000, endBalance: 9000 }],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ liabilities: [{ ...loan, target: goal, extraPayments: [] }] }),
      })),
    );
    render(<LiabilitiesSection />);
    fireEvent.click(await screen.findByRole('button', { name: 'See every payment' }));
    const panel = await screen.findByRole('dialog', { name: /Payments ·/ });
    const asItStands = panel.querySelectorAll('tbody tr').length;
    fireEvent.click(screen.getByRole('button', { name: 'Target' }));
    expect(panel.querySelectorAll('tbody tr').length).toBeLessThan(asItStands);
    expect(panel).toHaveTextContent('$3,000.00');
    expect(panel).toHaveTextContent(/sooner than as it stands/);
    const target = screen.getByRole('region', { name: 'Payoff target' });
    expect(target).toHaveTextContent('Paid off with this plan');
    expect(target).toHaveTextContent(/months? sooner than/);
    expect(target).toHaveTextContent('Interest saved');
  });
});
