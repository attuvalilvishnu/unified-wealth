import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoanExport, loanExport } from '@/components/accounts/LoanExport';

const save = vi.fn();
vi.mock('@/lib/export/tablePdf', () => ({
  buildTablePdf: vi.fn(async () => ({ output: () => new Blob(['pdf']), save })),
}));
const downloadCsv = vi.fn();
vi.mock('@/utils/csvExport', () => ({ downloadCsv: (...args) => downloadCsv(...args) }));

// Made-up loan
const loan = {
  id: 'l1',
  name: 'Car loan',
  lender: 'Bank',
  balance: 15000,
  originalAmount: 20000,
  interestRate: 6,
  payment: 500,
  paymentFrequency: 'monthly',
  nextPaymentDate: '2999-01-01',
  asOf: '2026-12-01',
  target: null,
  extraPayments: [],
};

afterEach(() => vi.clearAllMocks());

describe('loan export', () => {
  it('builds every payment with its columns and a summary', () => {
    const table = loanExport(loan, 'now', '2026-12-15');
    expect(table.columns.map((c) => c.label)).toEqual([
      'Date',
      'Payment',
      'Interest',
      'Pays down',
      'Left to pay',
    ]);
    expect(table.rows.length).toBeGreaterThan(10);
    expect(table.notes.join(' ')).toContain('Paid off');
  });

  it('carries the loan details, so the file is enough to set the loan up elsewhere', () => {
    const table = loanExport(
      { ...loan, kind: 'car_loan', startDate: '2026-01-01', termMonths: 48, endDate: '2030-01-01' },
      'now',
      '2026-12-15',
    );
    const byLabel = Object.fromEntries(table.details.map((d) => [d.label, d.plain]));
    expect(byLabel).toMatchObject({
      Loan: 'Car loan',
      Type: 'Car loan',
      Lender: 'Bank',
      'Loan amount (at the start)': 20000,
      'Interest rate': 6,
      Payment: 500,
      'Payment frequency': 'Monthly',
      'Term (months)': 48,
      'Start date': '2026-01-01',
      'Term ends (maturity)': '2030-01-01',
    });
    expect(byLabel['Payments left']).toBe(table.rows.length);
  });

  it('shows a preview, then downloads a PDF or a spreadsheet', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    render(<LoanExport loan={loan} />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    const preview = screen.getByLabelText('PDF preview');
    expect(preview).toHaveTextContent('Car loan: every payment');
    expect(preview).toHaveTextContent('Details');
    expect(preview).toHaveTextContent('Lender');
    fireEvent.click(screen.getByRole('button', { name: 'Download PDF' }));
    await vi.waitFor(() => expect(save).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Spreadsheet (CSV)' }));
    expect(screen.getByText(/Opens in Excel/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(downloadCsv).toHaveBeenCalledWith(
      expect.stringMatching(/^car-loan-payments-.*\.csv$/),
      expect.any(Array),
      expect.any(Array),
      expect.arrayContaining([
        ['Loan details', ''],
        ['Lender', 'Bank'],
      ]),
    );
  });

  it('exports any of the loans from the top of the page', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:preview');
    URL.revokeObjectURL = vi.fn();
    render(<LoanExport loans={[loan, { ...loan, id: 'l2', name: 'Second loan' }]} withLabel />);
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    fireEvent.click(screen.getByRole('button', { name: 'Second loan' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('Export · Second loan');
  });
});
