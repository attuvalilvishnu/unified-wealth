import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';
import { provenClaims } from '@/lib/tax/provenClaims';

// Made-up numbers: one child born in 2021, daycare paid, no receipt yet
const year = new Date().getFullYear();
const draft = (extra = {}) => ({
  [String(year)]: {
    province: 'ON',
    employmentIncome: '80000',
    childCareExpenses: '6000',
    family: { children: [{ id: 'c1', name: 'Maya', birth: '2021-05' }] },
    updatedAt: 1,
    ...extra,
  },
});
const open = (drafts) => {
  render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} initialSavedDrafts={drafts} />);
  fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
  fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
};

describe('Include proof', () => {
  beforeEach(() => window.localStorage.clear());

  it('counts the amounts entered when turned off, and says so', () => {
    const args = { year: 2025, childCareEntered: 6000, tuitionEntered: 4000, children: [{ birth: '2021-05' }], earnedIncome: 80000 };
    const on = provenClaims({ ...args, proofs: {} });
    expect(on.childCare.deduction).toBe(0);
    const off = provenClaims({ ...args, proofs: { required: false } });
    expect(off.childCare.deduction).toBe(6000);
    expect(off.tuition.transfer).toBe(4000);
    expect(off.unproven).toEqual(['child care', 'tuition transfer']);
    // The rules still apply: no more than $5,000 of tuition
    expect(provenClaims({ ...args, tuitionEntered: 7000, proofs: { required: false } }).tuition.transfer).toBe(5000);
  });

  it('is on by default: child care counts nothing until the receipt is added', async () => {
    open(draft());
    expect(screen.getByRole('checkbox', { name: /Include proof/ })).toBeChecked();
    const docs = screen.getByRole('group', { name: 'Child care documents' });
    expect(within(docs).getByRole('status')).toHaveTextContent('Add the child care receipt');
    expect(screen.getByText(/^Counts \$0(\.00)?$/)).toBeInTheDocument();

    const receipt = new File(
      ['Little Steps Daycare\nProvider: Little Steps Daycare Inc.\nBusiness number: 123456789 RR 0001\nChild care receipt ' + year + '\nChild: Maya\nTotal amount paid: $6,000.00'],
      'daycare-receipt.txt',
      { type: 'text/plain' }
    );
    fireEvent.change(within(docs).getByLabelText('Add child care receipt'), { target: { files: [receipt] } });
    await waitFor(() => expect(screen.getByText(/^Counts \$6,000(\.00)?$/)).toBeInTheDocument());
    expect(within(docs).getByText('daycare-receipt.txt')).toBeInTheDocument();
    expect(within(docs).getByText(/Provider: Little Steps Daycare Inc\./)).toBeInTheDocument();
  });

  it('warns when turned off, and the amount counts as entered', () => {
    open(draft());
    fireEvent.click(screen.getByRole('checkbox', { name: /Include proof/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('That risk is yours');
    expect(screen.getByText(/^Counts \$6,000(\.00)?$/)).toBeInTheDocument();
  });

  it('is on the Investments tab too, the same setting', () => {
    open(draft());
    fireEvent.click(screen.getByRole('tab', { name: 'Investments' }));
    const box = screen.getByRole('checkbox', { name: /Include proof: capital losses/ });
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(screen.getByRole('alert')).toHaveTextContent('capital losses count as you enter them');
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    expect(screen.getByRole('checkbox', { name: /Include proof: deductions/ })).not.toBeChecked();
  });

  it('doesn’t count a receipt for another year', async () => {
    open(draft());
    const docs = screen.getByRole('group', { name: 'Child care documents' });
    const old = new File([`Sunny Daycare child care receipt ${year - 3}\nTotal amount paid: $6,000.00`], 'old.txt', { type: 'text/plain' });
    fireEvent.change(within(docs).getByLabelText('Add child care receipt'), { target: { files: [old] } });
    expect(await within(docs).findByText(`It’s for ${year - 3}, not ${year}.`)).toBeInTheDocument();
    expect(screen.getByText(/^Counts \$0(\.00)?$/)).toBeInTheDocument();
  });
});
