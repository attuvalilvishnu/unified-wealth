import { beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TaxCalculatorClient } from '@/components/tax/TaxCalculatorClient';

// Made-up numbers: a low income in Ontario, rent paid, one child
const year = new Date().getFullYear();
const draft = (province) => ({
  [String(year)]: {
    province,
    employmentIncome: '24000',
    credits: { onRent: '12000' },
    family: { children: [{ id: 'c1', name: 'Maya', birth: '2021-05' }] },
    updatedAt: 1,
  },
});
const open = (province) => {
  render(<TaxCalculatorClient accounts={[]} transactions={[]} contributionEntries={[]} initialSavedDrafts={draft(province)} />);
};

describe('Ontario benefits on the Tax page', () => {
  beforeEach(() => window.localStorage.clear());

  it('shows the Trillium Benefit and the Ontario Child Benefit, and asks ON-BEN’s questions', () => {
    open('ON');
    expect(screen.getByText(/Ontario Trillium Benefit from July/)).toBeInTheDocument();
    expect(screen.getByText(/Ontario Child Benefit from July/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    expect(screen.getByRole('group', { name: 'Ontario Trillium Benefit (ON-BEN)' })).toBeInTheDocument();
  });

  it('leaves them out in another province', () => {
    open('BC');
    expect(screen.queryByText(/Ontario Trillium Benefit from July/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Edit numbers/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Deductions' }));
    expect(screen.queryByRole('group', { name: 'Ontario Trillium Benefit (ON-BEN)' })).toBeNull();
  });
});
